// Realtime event bus (unit 8: publish/subscribe). Services publish small events; every open
// SSE stream (realtime/stream.js) listens and forwards the ones its user is allowed to see.
// One process: Node's EventEmitter is enough. Several instances (docker compose --scale,
// Vercel): Redis pub/sub copies each event to every instance, so all streams receive it.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const redis = require('../config/redis');
const logger = require('../utils/logger');

const CHANNEL = 'syncora:events';
const instanceId = crypto.randomUUID(); // skip our own messages when they come back from Redis
const local = new EventEmitter();
local.setMaxListeners(0); // one listener per open stream

let subscriber = null;
if (redis) {
  // a Redis connection in subscribe mode can't run other commands, so it gets its own connection
  subscriber = redis.duplicate();
  subscriber.subscribe(CHANNEL).catch((err) => logger.warn('realtime subscribe failed', { err: err.message }));
  subscriber.on('message', (_channel, raw) => {
    try {
      const { origin, event } = JSON.parse(raw);
      if (origin !== instanceId) local.emit('event', event);
    } catch (err) {
      logger.warn('realtime message ignored', { err: err.message });
    }
  });
  subscriber.on('error', (err) => logger.warn('realtime Redis error', { err: err.message }));
}

/**
 * Publish an event. Shape: { type, team?, board?, task?, user?, actor?, meta? }
 * - team: delivered to every member of that team
 * - user: delivered only to that user (notifications)
 * Events carry ids and short text only; clients re-read details through the REST API,
 * so every permission check stays in the normal routes.
 */
function publish(event) {
  const full = {
    ...event,
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    team: event.team ? String(event.team) : undefined,
    board: event.board ? String(event.board) : undefined,
    task: event.task ? String(event.task) : undefined,
    user: event.user ? String(event.user) : undefined,
  };
  local.emit('event', full);
  if (redis) {
    redis.publish(CHANNEL, JSON.stringify({ origin: instanceId, event: full })).catch((err) => {
      logger.warn('realtime publish failed', { err: err.message });
    });
  }
  return full;
}

function subscribe(listener) {
  local.on('event', listener);
  return () => local.off('event', listener);
}

const mode = () => (redis ? 'redis' : 'in-process');

module.exports = { publish, subscribe, mode };
