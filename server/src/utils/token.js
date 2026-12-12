const jwt = require('jsonwebtoken');
const env = require('../config/env');

// Payload holds only the user id (sub). HS256, secret from env, 7 day expiry by default.
function signToken(userId) {
  return jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: env.jwtExpiresIn, algorithm: 'HS256' });
}

function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
}

// Stream ticket: EventSource can't send an Authorization header, so the client trades its
// JWT for a 60-second ticket that only opens /api/realtime/stream. The main token never
// appears in a URL (URLs end up in logs), and a ticket can't be used as a login token.
const TICKET_SECONDS = 60;
function signStreamTicket(userId) {
  return jwt.sign({ sub: String(userId), typ: 'stream' }, env.jwtSecret, { expiresIn: TICKET_SECONDS, algorithm: 'HS256' });
}

function verifyStreamTicket(ticket) {
  const payload = verifyToken(ticket);
  if (payload.typ !== 'stream') throw new jwt.JsonWebTokenError('not a stream ticket');
  return payload;
}

module.exports = { signToken, verifyToken, signStreamTicket, verifyStreamTicket, TICKET_SECONDS };
