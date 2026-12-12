const router = require('express').Router();
const notification = require('../controllers/notification.controller');
const { protect } = require('../middleware/auth');
const validate = require('../middleware/validate');
const nv = require('../validators/notification.validators');

// Personal data: every route is scoped to req.user in the service, so no team role check
router.use(protect);

router.get('/', validate(nv.listNotificationsRules), notification.list);
router.post('/read-all', notification.markAllRead);
router.patch('/:notificationId/read', validate(nv.notificationParamRules), notification.markRead);

module.exports = router;
