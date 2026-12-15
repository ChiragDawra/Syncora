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

// Sign in with GitHub: the "state" sent to GitHub and back. Signed, so it can't be forged,
// and it carries a nonce that must match an HttpOnly cookie, so a sign-in someone else
// started (login CSRF) is refused. link = the user who asked to connect GitHub to an account.
function signOauthState({ nonce, link }) {
  return jwt.sign({ typ: 'oauth_state', nonce, ...(link ? { link: String(link) } : {}) }, env.jwtSecret, { expiresIn: 600, algorithm: 'HS256' });
}
function verifyOauthState(state) {
  const payload = verifyToken(state);
  if (payload.typ !== 'oauth_state') throw new jwt.JsonWebTokenError('not an oauth state');
  return payload;
}

// "Connect GitHub" from the profile is a full-page redirect, which can't carry the JWT
// header, so the app first trades its JWT for this 2-minute, single-purpose link ticket
function signLinkTicket(userId) {
  return jwt.sign({ sub: String(userId), typ: 'github_link' }, env.jwtSecret, { expiresIn: 120, algorithm: 'HS256' });
}
function verifyLinkTicket(ticket) {
  const payload = verifyToken(ticket);
  if (payload.typ !== 'github_link') throw new jwt.JsonWebTokenError('not a link ticket');
  return payload;
}

module.exports = { signToken, verifyToken, signStreamTicket, verifyStreamTicket, TICKET_SECONDS, signOauthState, verifyOauthState, signLinkTicket, verifyLinkTicket };
