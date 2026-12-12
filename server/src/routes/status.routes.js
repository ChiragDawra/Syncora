const router = require('express').Router();
const { status } = require('../controllers/status.controller');

router.get('/', status); // public: the status page works even when you are logged out

module.exports = router;
