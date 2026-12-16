// Webhook signatures (HMAC-SHA256). GitHub signs the raw request body with the secret both
// sides share and sends "X-Hub-Signature-256: sha256=<hex>". We sign the same bytes and
// compare. Anyone without the secret cannot make a valid signature, so a forged "PR merged"
// request is refused before it touches the database.
const crypto = require('crypto');

function sign(secret, rawBody) {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

// timingSafeEqual takes the same time whatever the first wrong byte, so an attacker can't
// guess the signature one byte at a time by measuring response times
function verify(secret, rawBody, header) {
  if (!secret || !rawBody || typeof header !== 'string') return false;
  const expected = Buffer.from(sign(secret, rawBody));
  const received = Buffer.from(header);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

module.exports = { sign, verify };
