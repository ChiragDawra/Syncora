const router = require('express').Router();
const github = require('../controllers/github.controller');
const { createLimiter } = require('../middleware/rateLimit');
const env = require('../config/env');

// GitHub can send bursts (a push with CI on several jobs), so webhooks get their own limit
const hookLimiter = env.isTest ? (_req, _res, next) => next() : createLimiter(600);

// No protect(): GitHub has no Syncora login. The HMAC signature proves the sender.
router.post('/webhook/:teamId', hookLimiter, github.webhook);

module.exports = router;
