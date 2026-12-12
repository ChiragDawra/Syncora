const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { ok } = require('../utils/ApiResponse');
const User = require('../models/User');
const { teamIdsFor } = require('../services/team.service');
const { signStreamTicket, verifyStreamTicket, TICKET_SECONDS } = require('../utils/token');
const stream = require('../realtime/stream');

// POST /api/realtime/ticket (logged in): a 60-second ticket for opening the stream
exports.ticket = asyncHandler(async (req, res) => ok(res, { ticket: signStreamTicket(req.user._id), expiresIn: TICKET_SECONDS }));

// GET /api/realtime/stream?ticket=... : Server-Sent Events for this user's teams and notifications
exports.stream = asyncHandler(async (req, res) => {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  if (!ticket) throw new AppError('A stream ticket is required', 401, 'NO_TOKEN');
  const payload = verifyStreamTicket(ticket); // expired or wrong kind -> 401 in errorHandler
  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) throw new AppError('This account no longer exists', 401, 'INVALID_TOKEN');
  stream.open(req, res, user, await teamIdsFor(user._id));
});
