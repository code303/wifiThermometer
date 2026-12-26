const express = require('express');
const router = express.Router();
const database = require('../database/database');

router.get('/', (req, res) => {
    console.log('-> GET /monitor');
    const currentSample = getLatestSample();
    console.log('<- ', currentSample ? currentSample.temperature + ' ' + currentSample.timestamp : 'no samples');

    res.render('monitor', {
        temperature: currentSample?.temperature,
        humidity: currentSample?.humidity,
        timestamp: currentSample?.timestamp
    });
});

const getLatestSample = () => {
    const allSamplesOfLastDay = database.readSamplesOfLatestDay();
    const latestSample = allSamplesOfLastDay[allSamplesOfLastDay.length - 1];
    return latestSample;
};

module.exports = router;
