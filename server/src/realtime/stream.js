// Server-Sent Events (SSE): one long-lived HTTP response per open browser tab.
// The server writes "data: {...}\n\n" lines whenever something changes; the browser's
// built-in EventSource reconnects on its own. No WebSocket library is needed, and it is
// plain HTTP, so it passes through the Vite proxy, nginx and Vercel.
const env = require('../config/env');
const bus = require('./bus');
const logger = require('../utils/logger');

const HEARTBEAT_MS = 25000; // a comment line keeps proxies from closing an idle connection
const connections = new Set(); // { userId, teams: Set<string>, res }

const write = (res, chunk) => {
  res.write(chunk);
  if (typeof res.flush === 'function') res.flush(); // push through compression right away
};

// Who receives an event: personal events go to one user, team events to the team's members
function canDeliver(conn, event) {
  if (event.user) return event.user === conn.userId;
  return Boolean(event.team) && conn.teams.has(event.team);
}

// Keep each connection's team list current without a database read per event
function updateMembership(conn, event) {
  const target = event.meta && event.meta.userId ? String(event.meta.userId) : null;
  const actor = event.actor ? String(event.actor._id || event.actor) : null;
  if (event.type === 'team.created' && actor === conn.userId) conn.teams.add(event.team);
  if (event.type === 'member.added' && target === conn.userId) conn.teams.add(event.team);
}

function afterDelivery(conn, event) {
  const target = event.meta && event.meta.userId ? String(event.meta.userId) : null;
  if (event.type === 'member.removed' && target === conn.userId) conn.teams.delete(event.team);
  if (event.type === 'team.deleted') conn.teams.delete(event.team);
}

/**
 * Open a stream for an authenticated user. teamIds: the teams they belong to right now.
 */
function open(req, res, user, teamIds) {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // tell nginx not to buffer
  });
  res.flushHeaders();

  const conn = { userId: String(user._id), teams: new Set(teamIds.map(String)), res };
  connections.add(conn);

  write(res, 'retry: 3000\n\n'); // reconnect delay hint for EventSource
  write(res, `data: ${JSON.stringify({ type: 'ready', at: new Date().toISOString(), mode: bus.mode() })}\n\n`);

  const unsubscribe = bus.subscribe((event) => {
    updateMembership(conn, event);
    if (canDeliver(conn, event)) write(res, `id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
    afterDelivery(conn, event);
  });
  const heartbeat = setInterval(() => write(res, ': ping\n\n'), HEARTBEAT_MS);

  // Serverless hosts cut long requests, so end the stream ourselves first; the client reconnects
  const maxTimer = env.streamMaxSeconds ? setTimeout(() => res.end(), env.streamMaxSeconds * 1000) : null;

  const close = () => {
    clearInterval(heartbeat);
    if (maxTimer) clearTimeout(maxTimer);
    unsubscribe();
    connections.delete(conn);
  };
  req.on('close', close);
  res.on('error', (err) => {
    logger.debug('stream error', { err: err.message });
    close();
  });
}

const stats = () => ({ mode: bus.mode(), connections: connections.size, users: new Set([...connections].map((c) => c.userId)).size });

module.exports = { open, stats, canDeliver, updateMembership, afterDelivery };
