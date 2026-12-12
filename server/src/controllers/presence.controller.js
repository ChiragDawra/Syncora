const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/ApiResponse');
const presence = require('../services/presence.service');

exports.list = asyncHandler(async (req, res) => ok(res, { viewers: await presence.viewers(req.board._id) }));
exports.heartbeat = asyncHandler(async (req, res) => ok(res, { viewers: await presence.heartbeat(req.board, req.user) }));
exports.leave = asyncHandler(async (req, res) => ok(res, await presence.leave(req.board, req.user)));
