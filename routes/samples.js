const express = require('express');
const router = express.Router();
const database = require('../database/database');

router.get('/', (req, res) => {
    console.log('GET /samples');
    res.json(database.readAllSamples());
});

router.get('/latest', (req, res) => {
    console.log('-> GET /samples/latest');
    const samples = database.readSamplesOfLatestDay();
    const latestSample = samples[samples.length - 1];
    if (!latestSample) {
        return res.status(404).json({ error: 'No samples available' });
    }
    console.log('<- ' + latestSample.temperature + ' ' + latestSample.timestamp);
    res.send(latestSample.temperature.toString());
});

router.get('/:id', (req, res) => {
    const sample = database.readSample(req.params.id);
    res.json(sample);
});

router.post('/', (req, res) => {
    console.log('POST');
    const temperature = parseMeasurement(req.body.temperature);
    const humidity = parseMeasurement(req.body.humidity);
    if (temperature === null || humidity === null) {
        return res.status(400).json({ error: 'temperature and humidity must be numbers' });
    }
    const linuxTimestamp = Date.now();
    const isoDateString = new Date(linuxTimestamp).toISOString();
    const sample = {
        id: linuxTimestamp,
        timestamp: isoDateString,
        temperature: temperature,
        humidity: humidity
    };
        
    database.writeSample(sample);
    res.statusCode = 201;
    res.set('Content-Type', 'application/json');
    res.json(sample);
});

router.put('/', (req, res) => {
    res.json({sampleId: req.params.id});
});

// Accepts numbers and numeric strings (form encoded bodies), returns null for anything else
const parseMeasurement = (value) => {
    const isNumeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
    const number = isNumeric ? Number(value) : NaN;
    return Number.isFinite(number) ? number : null;
};

module.exports = router;
