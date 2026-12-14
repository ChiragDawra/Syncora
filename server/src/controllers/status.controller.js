const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/ApiResponse');
const env = require('../config/env');
const redis = require('../config/redis');
const metrics = require('../utils/metrics');
const stream = require('../realtime/stream');
const ws = require('../realtime/ws');
const { version } = require('../../package.json');

const DB_STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];

async function dbCheck() {
  const state = DB_STATES[mongoose.connection.readyState] || 'unknown';
  if (state !== 'connected') return { state, pingMs: null };
  const start = process.hrtime.bigint();
  try {
    await mongoose.connection.db.admin().ping();
    return { state, pingMs: Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10 };
  } catch {
    return { state: 'error', pingMs: null };
  }
}

// GET /api/status: public, read-only operational view for the status page.
// Holds no user data and no secrets: versions, uptime, dependency health and traffic numbers.
exports.status = asyncHandler(async (_req, res) => {
  const db = await dbCheck();
  const cache = redis ? { enabled: true, state: redis.status === 'ready' ? 'connected' : redis.status } : { enabled: false, state: 'off' };
  const mem = process.memoryUsage();
  ok(res, {
    status: db.state === 'connected' ? 'operational' : 'degraded',
    version,
    commit: env.gitSha ? env.gitSha.slice(0, 7) : null,
    environment: env.nodeEnv,
    demoMode: env.demoMode,
    startedAt: metrics.startedAt,
    uptimeSeconds: Math.round(process.uptime()),
    node: process.version,
    memoryMb: Math.round(mem.rss / 1048576),
    db,
    cache,
    realtime: { ...stream.stats(), websockets: ws.stats().connections },
    requests: metrics.snapshot(),
    checkedAt: new Date(),
  });
});
