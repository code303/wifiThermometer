const MINUTE = 60 * 1000;
const BUCKET_MINUTES = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440];
const MAX_POINTS = 500;

const chooseBucketSize = (duration) => {
    const minutes = BUCKET_MINUTES.find(size => duration / (size * MINUTE) <= MAX_POINTS);
    return (minutes || Math.ceil(duration / MINUTE / MAX_POINTS)) * MINUTE;
};

const createStats = () => ({ min: Infinity, max: -Infinity, sum: 0, count: 0 });

const addValue = (stats, value) => {
    stats.min = Math.min(stats.min, value);
    stats.max = Math.max(stats.max, value);
    stats.sum += value;
    stats.count++;
};

const summarize = (stats) => stats.count === 0 ? null : {
    min: stats.min,
    avg: Math.round(stats.sum / stats.count * 100) / 100,
    max: stats.max
};

// Reduces samples to at most MAX_POINTS (+1) buckets with min, average and max.
// Buckets without samples are omitted, so gaps in the recording stay visible.
const aggregate = (samples, from, to) => {
    const bucketSize = chooseBucketSize(to - from);
    const buckets = new Map();
    const total = { temperature: createStats(), humidity: createStats() };

    for (const sample of samples) {
        if (!Number.isFinite(sample.temperature) || !Number.isFinite(sample.humidity)) {
            continue;
        }
        const index = Math.floor((Date.parse(sample.timestamp) - from) / bucketSize);
        if (!buckets.has(index)) {
            buckets.set(index, { temperature: createStats(), humidity: createStats() });
        }
        for (const stats of [buckets.get(index), total]) {
            addValue(stats.temperature, sample.temperature);
            addValue(stats.humidity, sample.humidity);
        }
    }

    const points = [...buckets.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, stats]) => ({
            time: from + index * bucketSize,
            temperature: summarize(stats.temperature),
            humidity: summarize(stats.humidity)
        }));

    return {
        from,
        to,
        bucketSize,
        count: total.temperature.count,
        temperature: summarize(total.temperature),
        humidity: summarize(total.humidity),
        points
    };
};

module.exports = { aggregate };
