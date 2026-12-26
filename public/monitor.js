'use strict';

const DAY = 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL = 60 * 1000;
const MARGIN = { top: 10, right: 12, bottom: 26, left: 40 };
const MEASURES = {
    temperature: { label: 'Temperatur', unit: '°C', minSpan: 2 },
    humidity: { label: 'Luftfeuchte', unit: '%', minSpan: 5 }
};

const form = document.getElementById('range');
const charts = document.getElementById('charts');
const message = document.getElementById('message');
const cards = [...document.querySelectorAll('.card[data-measure]')];

let history = null;
let requestId = 0;

const formatNumber = (value, digits = 1) =>
    value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const formatTime = (time) =>
    new Date(time).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const toDateInput = (date) =>
    [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');

const element = (name, attributes = {}, text) => {
    const node = document.createElement(name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
};
const svgElement = (name, attributes = {}, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
};

// --- Selected range, kept in the URL so it survives reloads and can be bookmarked ---

const readSelection = () => {
    const params = new URLSearchParams(location.search);
    const from = new Date(params.get('from') + 'T00:00');
    const to = new Date(params.get('to') + 'T00:00');
    if (from <= to) return { from, to };
    const days = Number(params.get('days'));
    return { days: [1, 7, 30, 90].includes(days) ? days : 1 };
};

const getInterval = (selection) => {
    if (selection.days) {
        const now = Date.now();
        return { from: now - selection.days * DAY, to: now };
    }
    const end = new Date(selection.to);
    end.setDate(end.getDate() + 1); // the last day is included
    return { from: selection.from.getTime(), to: Math.min(end.getTime() - 1, Math.max(Date.now(), selection.from.getTime() + 1)) };
};

const showSelection = (selection) => {
    form.querySelectorAll('[data-days]').forEach(button =>
        button.setAttribute('aria-pressed', String(Number(button.dataset.days) === selection.days)));
    const interval = getInterval(selection);
    form.elements.from.value = toDateInput(selection.from || new Date(interval.from));
    form.elements.to.value = toDateInput(selection.to || new Date(interval.to));
};

const select = (query) => {
    window.history.replaceState(null, '', '?' + new URLSearchParams(query));
    showSelection(readSelection());
    load();
};

// --- Data ---

const showMessage = (text) => {
    message.textContent = text || '';
    message.hidden = !text;
};

const load = async () => {
    const id = ++requestId;
    const { from, to } = getInterval(readSelection());
    charts.classList.add('loading');
    try {
        const query = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
        const response = await fetch('/samples/history?' + query);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        if (id !== requestId) return; // a newer selection is already loading
        history = result;
        charts.hidden = history.points.length === 0;
        showMessage(history.points.length === 0 ? 'Für diesen Zeitraum gibt es keine Messwerte.' : '');
        render();
    } catch (error) {
        if (id !== requestId) return;
        console.error(error);
        showMessage('Die Messwerte konnten nicht geladen werden.');
    }
    charts.classList.remove('loading');
};

const refreshCurrent = async () => {
    const response = await fetch('/monitor');
    if (!response.ok) return;
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    for (const name of ['temperature', 'humidity', 'timestamp']) {
        document.getElementById(name).textContent = page.getElementById(name).textContent;
    }
};

// --- Chart ---

const niceScale = (min, max, minSpan) => {
    const missing = Math.max(0, minSpan - (max - min)) / 2;
    const low = min - missing;
    const high = max + missing;
    const raw = (high - low) / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map(factor => factor * power).find(candidate => candidate >= raw);
    const start = Math.floor(low / step + 1e-9);
    const end = Math.ceil(high / step - 1e-9);
    return {
        min: start * step,
        max: end * step,
        digits: step < 1 ? 1 : 0,
        ticks: Array.from({ length: end - start + 1 }, (_, i) => (start + i) * step)
    };
};

// Ticks follow the local calendar, so days start at midnight even across daylight saving changes
const timeTicks = (from, to, maxCount) => {
    const hours = [1, 2, 3, 6, 12, 24, 48, 96, 168, 336, 720, 1440, 2880, 8760]
        .find(step => (to - from) / (step * DAY / 24) <= maxCount) || 17520;
    const ticks = [];
    const date = new Date(from);
    date.setHours(0, 0, 0, 0);
    while (date.getTime() <= to) {
        if (date.getTime() >= from) ticks.push(new Date(date));
        if (hours < 24) date.setHours(date.getHours() + hours);
        else date.setDate(date.getDate() + hours / 24);
    }
    return ticks.map(tick => ({
        time: tick.getTime(),
        label: hours < 24 && tick.getHours() !== 0
            ? tick.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
            : tick.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', ...(to - from > 330 * DAY && { year: '2-digit' }) })
    }));
};

// Splits the points wherever samples are missing, so that no line is drawn across a gap
const splitAtGaps = (points, bucketSize) => {
    const segments = [];
    points.forEach((point, i) => {
        if (i === 0 || point.time - points[i - 1].time > 2.5 * bucketSize) segments.push([]);
        segments[segments.length - 1].push(point);
    });
    return segments;
};

const renderChart = (card) => {
    const measure = card.dataset.measure;
    const { label, unit, minSpan } = MEASURES[measure];
    const { points, bucketSize, from, to } = history;
    const total = history[measure];
    card.querySelector('.summary').textContent =
        `min ${formatNumber(total.min)} · Ø ${formatNumber(total.avg)} · max ${formatNumber(total.max)} ${unit}`;

    const plot = card.querySelector('.plot');
    const hadFocus = plot.contains(document.activeElement);
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    const right = width - MARGIN.right;
    const bottom = height - MARGIN.bottom;
    const scale = niceScale(total.min, total.max, minSpan);
    const x = (time) => MARGIN.left + (time - from) / (to - from) * (right - MARGIN.left);
    const y = (value) => bottom - (value - scale.min) / (scale.max - scale.min) * (bottom - MARGIN.top);
    const center = (point) => x(Math.min(point.time + bucketSize / 2, to));

    const svg = svgElement('svg', {
        viewBox: `0 0 ${width} ${height}`, tabindex: 0, role: 'img',
        'aria-label': `${label} im gewählten Zeitraum. Mit den Pfeiltasten einzelne Werte ablesen.`
    });
    for (const tick of scale.ticks) {
        svg.append(
            svgElement('line', { class: 'grid', x1: MARGIN.left, x2: right, y1: y(tick), y2: y(tick) }),
            svgElement('text', { x: MARGIN.left - 6, y: y(tick) + 4, 'text-anchor': 'end' }, formatNumber(tick, scale.digits)));
    }
    svg.append(svgElement('line', { class: 'axis', x1: MARGIN.left, x2: right, y1: bottom, y2: bottom }));
    for (const tick of timeTicks(from, to, width / 65)) {
        const position = x(tick.time);
        svg.append(svgElement('line', { class: 'axis', x1: position, x2: position, y1: bottom, y2: bottom + 4 }));
        if (position > MARGIN.left + 14 && position < right - 8) {
            svg.append(svgElement('text', { x: position, y: bottom + 18, 'text-anchor': 'middle' }, tick.label));
        }
    }
    const path = (list) => list.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join('L');
    for (const segment of splitAtGaps(points, bucketSize)) {
        const upper = segment.map(point => [center(point), y(point[measure].max)]);
        const lower = segment.map(point => [center(point), y(point[measure].min)]).reverse();
        const line = segment.map(point => [center(point), y(point[measure].avg)]);
        // The repeated last position makes a segment of one point visible as a dot
        svg.append(
            svgElement('path', { class: 'band', d: `M${path([...upper, ...lower])}Z` }),
            svgElement('path', { class: 'line', d: `M${path([...line, line[line.length - 1]])}` }));
    }

    const crosshair = svgElement('line', { class: 'crosshair', y1: MARGIN.top, y2: bottom, visibility: 'hidden' });
    const dot = svgElement('circle', { class: 'dot', r: 5, visibility: 'hidden' });
    svg.append(crosshair, dot);
    const tooltip = element('div', { class: 'tooltip', hidden: '' });
    plot.replaceChildren(svg, tooltip);

    card.highlight = (index, withTooltip) => {
        const visibility = index === null ? 'hidden' : 'visible';
        crosshair.setAttribute('visibility', visibility);
        dot.setAttribute('visibility', visibility);
        tooltip.hidden = index === null || !withTooltip;
        if (index === null) return;
        const point = points[index];
        const position = center(point);
        crosshair.setAttribute('x1', position);
        crosshair.setAttribute('x2', position);
        dot.setAttribute('cx', position);
        dot.setAttribute('cy', y(point[measure].avg));
        if (!withTooltip) return;
        tooltip.replaceChildren(element('div', { class: 'detail' }, formatTime(point.time)));
        for (const [name, info] of Object.entries(MEASURES)) {
            const values = point[name];
            const row = element('div', { class: 'key-' + name });
            row.append(
                element('span', { class: 'key' }),
                element('strong', {}, `${formatNumber(values.avg)} ${info.unit}`),
                element('span', { class: 'detail' }, values.min === values.max
                    ? ` ${info.label}`
                    : ` ${info.label} (${formatNumber(values.min)} – ${formatNumber(values.max)})`));
            tooltip.append(row);
        }
        const left = position + 12 + tooltip.offsetWidth > width ? position - 12 - tooltip.offsetWidth : position + 12;
        tooltip.style.left = Math.max(0, Math.min(left, width - tooltip.offsetWidth)) + 'px';
    };

    let current = null;
    const highlight = (index) => {
        current = index;
        cards.forEach(other => other.highlight?.(index, other === card));
    };
    svg.addEventListener('pointermove', (event) => {
        const time = from + (event.clientX - svg.getBoundingClientRect().left - MARGIN.left) / (right - MARGIN.left) * (to - from) - bucketSize / 2;
        let nearest = 0;
        points.forEach((point, i) => {
            if (Math.abs(point.time - time) < Math.abs(points[nearest].time - time)) nearest = i;
        });
        highlight(nearest);
    });
    svg.addEventListener('pointerleave', () => highlight(null));
    svg.addEventListener('blur', () => highlight(null));
    svg.addEventListener('keydown', (event) => {
        const last = points.length - 1;
        const position = current ?? last;
        const target = {
            ArrowLeft: Math.max(0, position - 1),
            ArrowRight: Math.min(last, position + 1),
            Home: 0,
            End: last
        }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        highlight(target);
    });
    if (hadFocus) svg.focus({ preventScroll: true });
};

const formatDuration = (duration) => {
    const minutes = duration / 60000;
    if (minutes < 60) return minutes === 1 ? '1 Minute' : `${minutes} Minuten`;
    if (minutes < 1440) return minutes === 60 ? '1 Stunde' : `${formatNumber(minutes / 60, 0)} Stunden`;
    return minutes === 1440 ? '1 Tag' : `${formatNumber(minutes / 1440, 1)} Tage`;
};

const render = () => {
    if (!history || history.points.length === 0) return;
    cards.forEach(renderChart);
    document.getElementById('note').textContent =
        `${history.count.toLocaleString('de-DE')} Messwerte. Linie: Mittelwert je ${formatDuration(history.bucketSize)}, helle Fläche: Minimum bis Maximum.`;
    const rows = history.points.map(point => {
        const row = element('tr');
        row.append(element('td', {}, formatTime(point.time)));
        for (const name of Object.keys(MEASURES)) {
            for (const key of ['avg', 'min', 'max']) row.append(element('td', {}, formatNumber(point[name][key])));
        }
        return row;
    }).reverse();
    document.querySelector('.monitor tbody').replaceChildren(...rows);
};

form.addEventListener('click', (event) => {
    if (event.target.dataset.days) select({ days: event.target.dataset.days });
});
form.addEventListener('submit', (event) => {
    event.preventDefault();
    const { from, to } = form.elements;
    const swap = from.value > to.value;
    select({ from: swap ? to.value : from.value, to: swap ? from.value : to.value });
});

let renderedWidth = 0;
new ResizeObserver(() => {
    if (charts.clientWidth !== renderedWidth) {
        renderedWidth = charts.clientWidth;
        render();
    }
}).observe(charts);

showSelection(readSelection());
load();
setInterval(() => {
    if (document.hidden) return;
    refreshCurrent().catch(console.error);
    // Do not redraw while someone is reading a value or when only past days are shown
    if (readSelection().days && !charts.querySelector('.tooltip:not([hidden])')) load();
}, REFRESH_INTERVAL);
