const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/ApiResponse');
const notifications = require('../services/notification.service');

exports.list = asyncHandler(async (req, res) => {
  const { items, meta } = await notifications.list(req.user._id, req.query);
  ok(res, items, meta);
});

exports.markRead = asyncHandler(async (req, res) => ok(res, { notification: await notifications.markRead(req.user._id, req.params.notificationId) }));

exports.markAllRead = asyncHandler(async (req, res) => ok(res, await notifications.markAllRead(req.user._id)));
