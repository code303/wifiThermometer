const express = require('express');
const router = express.Router();
const diagnostics = require('../lib/diagnostics');

router.get('/', (req, res) => {
    res.json(diagnostics.readLatest());
});

router.post('/', (req, res) => {
    const entry = diagnostics.createEntry(req.body);
    if (entry === null) {
        return res.status(400).json({ error: 'event is required' });
    }
    console.log('Diagnostics: ' + JSON.stringify(entry));
    diagnostics.write(entry);
    res.status(201).json(entry);
});

module.exports = router;
