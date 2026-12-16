const router = require('express').Router();
const demo = require('../controllers/demo.controller');
const { protect, restrictTo } = require('../middleware/auth');

router.get('/', demo.config);
router.post('/reset', protect, restrictTo('admin'), demo.reset);

module.exports = router;
