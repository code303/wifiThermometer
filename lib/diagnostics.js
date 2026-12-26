const fs = require('fs');
const path = require('path');

// One JSON object per line, stored next to the samples so that it shares their Docker volume
const FILE = path.join(__dirname, '..', 'database', 'data', 'diagnostics.jsonl');
const TEXT_FIELDS = ['event', 'resetReason', 'restartCause'];
const NUMBER_FIELDS = ['uptime', 'restarts', 'sensorFailures', 'connectionFailures', 'rssi', 'freeHeap'];
const MAX_ENTRIES = 200;

// Keeps only known fields, returns null if the message is unusable
const createEntry = (body) => {
    if (!body || typeof body.event !== 'string' || body.event === '') {
        return null;
    }
    const entry = { timestamp: new Date().toISOString() };
    for (const field of TEXT_FIELDS) {
        if (typeof body[field] === 'string') entry[field] = body[field].slice(0, 64);
    }
    for (const field of NUMBER_FIELDS) {
        if (Number.isFinite(body[field])) entry[field] = body[field];
    }
    return entry;
};

const write = (entry) => fs.appendFileSync(FILE, JSON.stringify(entry) + '\n');

const parse = (line) => {
    try {
        return JSON.parse(line);
    } catch {
        return null; // e.g. a line that was cut off by a power failure
    }
};

// Newest entry first
const readLatest = () => {
    if (!fs.existsSync(FILE)) {
        return [];
    }
    return fs.readFileSync(FILE, 'utf8').split('\n').map(parse).filter(entry => entry !== null).slice(-MAX_ENTRIES).reverse();
};

module.exports = { createEntry, write, readLatest };
