const router = require('express').Router();
const realtime = require('../controllers/realtime.controller');
const { protect } = require('../middleware/auth');
const { createLimiter } = require('../middleware/rateLimit');
const env = require('../config/env');

// Streams reconnect on their own, so they get their own limit instead of the shared API one
const streamLimiter = env.isTest ? (_req, _res, next) => next() : createLimiter(300);

router.post('/ticket', streamLimiter, protect, realtime.ticket);
router.get('/stream', streamLimiter, realtime.stream);

module.exports = router;
