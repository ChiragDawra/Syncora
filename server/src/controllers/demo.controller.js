const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { ok } = require('../utils/ApiResponse');
const env = require('../config/env');
const logger = require('../utils/logger');

// The seeded demo accounts (scripts/seed.js). Shown on the login page only in demo mode.
const ACCOUNTS = [
  { key: 'owner', label: 'Owner', name: 'Chirag Dawra', email: 'owner@syncora.dev', note: 'Team owner and platform admin: can do everything' },
  { key: 'admin', label: 'Admin', name: 'Bhumika', email: 'admin@syncora.dev', note: 'Team admin: boards and members, not team delete' },
  { key: 'member', label: 'Member', name: 'Chahat', email: 'member@syncora.dev', note: 'Member: tasks and comments, no settings' },
  { key: 'outsider', label: 'Outsider', name: 'Outsider Olu', email: 'outsider@syncora.dev', note: 'Another team: shows the 403 when opening Syncora Core' },
];
const PASSWORD = 'Password123';

// GET /api/demo: is demo mode on, and which accounts can the login page offer
exports.config = (_req, res) => ok(res, env.demoMode ? { enabled: true, password: PASSWORD, accounts: ACCOUNTS } : { enabled: false });

// POST /api/demo/reset (platform admin, demo mode only): wipe and re-seed the database
exports.reset = asyncHandler(async (req, res) => {
  if (!env.demoMode) throw new AppError('Demo mode is off', 404, 'NOT_FOUND');
  logger.warn('demo reset requested', { by: String(req.user._id) });
  const seed = require('../../scripts/seed'); // loaded on demand, the normal API never needs it
  const summary = await seed({ log: (msg) => logger.info(msg) });
  ok(res, { reset: true, ...summary });
});
