// WebSocket live feed (RFC 6455), written on Node's http "upgrade" event with no library.
// SSE (stream.js) is one-way and plain HTTP, which suits the board refresh. WebSockets are a
// full-duplex TCP channel after one HTTP handshake: the server pushes events, the browser can
// send frames back (ping, close). Both feed from the same event bus and the same team filter.
//
// Handshake: the browser sends Sec-WebSocket-Key; we answer 101 Switching Protocols with
// Sec-WebSocket-Accept = base64(sha1(key + GUID)). After that, data moves in frames:
// [FIN+opcode][MASK+length][(extended length)][(mask key)][payload]. Browser frames are always
// masked; server frames never are.
const crypto = require('crypto');
const { URL } = require('url');
const bus = require('./bus');
const stream = require('./stream');
const logger = require('../utils/logger');
const { verifyStreamTicket } = require('../utils/token');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PATH = '/api/realtime/ws';
const MAX_FRAME = 64 * 1024; // the browser only sends small control frames
const PING_MS = 25000;
const OP = { text: 0x1, close: 0x8, ping: 0x9, pong: 0xa };
const sockets = new Set();
const raw = new Set(); // every upgraded socket, even mid-handshake, so shutdown can close them

const acceptKey = (key) => crypto.createHash('sha1').update(key + GUID).digest('base64');

// Server -> browser frame: FIN set, no mask
function frame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x80 | opcode, data.length]);
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([header, data]);
}

// Browser -> server frames: read as many whole frames as the buffer holds
function parseFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (buffer.length < pos + 2) break;
      len = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (buffer.length < pos + 8) break;
      const big = buffer.readBigUInt64BE(pos);
      if (big > BigInt(MAX_FRAME)) return { frames, rest: Buffer.alloc(0), error: 1009 };
      len = Number(big);
      pos += 8;
    }
    if (len > MAX_FRAME) return { frames, rest: Buffer.alloc(0), error: 1009 }; // message too big
    if (!masked) return { frames, rest: Buffer.alloc(0), error: 1002 }; // protocol error
    if (buffer.length < pos + 4 + len) break;
    const mask = buffer.subarray(pos, pos + 4);
    const payload = Buffer.from(buffer.subarray(pos + 4, pos + 4 + len));
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    frames.push({ fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload });
    offset = pos + 4 + len;
  }
  return { frames, rest: buffer.subarray(offset) };
}

function refuse(socket, status, text) {
  // send the answer, then drop the connection (no keep-alive on a refused upgrade)
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
}

function closeFrame(code) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(code, 0);
  return frame(OP.close, b);
}

/**
 * Attach the WebSocket endpoint to an http.Server. lookup(userId) returns { user, teamIds }
 * (injected so this file has no database code and tests can run it on any server).
 */
function attach(server, lookup) {
  server.on('upgrade', async (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return refuse(socket, 400, 'Bad Request');
    }
    if (url.pathname !== PATH) {
      if (server.listenerCount('upgrade') === 1) socket.destroy(); // nobody else will answer it
      return undefined;
    }
    socket.on('error', () => socket.destroy());
    raw.add(socket);
    socket.on('close', () => raw.delete(socket));

    const key = req.headers['sec-websocket-key'];
    const isWs = String(req.headers.upgrade || '').toLowerCase() === 'websocket';
    if (!isWs || !key || req.headers['sec-websocket-version'] !== '13') return refuse(socket, 400, 'Bad Request');

    // same 60-second ticket as the SSE stream: the main JWT never goes in a URL
    let account;
    try {
      const payload = verifyStreamTicket(url.searchParams.get('ticket') || '');
      account = await lookup(payload.sub);
    } catch {
      account = null;
    }
    if (!account || !account.user) return refuse(socket, 401, 'Unauthorized');
    if (socket.destroyed) return undefined;

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
    );
    socket.setNoDelay(true);

    const conn = { userId: String(account.user._id), teams: new Set(account.teamIds.map(String)), socket };
    sockets.add(conn);
    const send = (obj) => {
      if (!socket.destroyed) socket.write(frame(OP.text, JSON.stringify(obj)));
    };
    send({ type: 'ready', transport: 'websocket', at: new Date().toISOString(), mode: bus.mode() });

    const unsubscribe = bus.subscribe((event) => {
      stream.updateMembership(conn, event);
      if (stream.canDeliver(conn, event)) send(event);
      stream.afterDelivery(conn, event);
    });
    const heartbeat = setInterval(() => !socket.destroyed && socket.write(frame(OP.ping)), PING_MS);

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      sockets.delete(conn);
    };
    const shut = (code) => {
      if (!socket.destroyed) socket.end(closeFrame(code));
      cleanup();
    };

    let pending = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    const onData = (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      const { frames, rest, error } = parseFrames(pending);
      pending = rest;
      for (const f of frames) {
        if (f.opcode === OP.close) return shut(1000); // answer the close handshake
        if (f.opcode === OP.ping) socket.write(frame(OP.pong, f.payload));
        if (f.opcode === OP.text) {
          // the only message a client sends: {"type":"ping"} -> {"type":"pong"}
          try {
            if (JSON.parse(f.payload.toString('utf8')).type === 'ping') send({ type: 'pong', at: new Date().toISOString() });
          } catch {
            /* ignore anything else */
          }
        }
      }
      if (error) shut(error);
      return undefined;
    };
    socket.on('data', onData);
    if (pending.length) onData(Buffer.alloc(0));
    socket.on('close', cleanup);
    socket.on('end', cleanup);
    logger.debug('websocket open', { user: conn.userId });
    return undefined;
  });
}

const stats = () => ({ connections: sockets.size });

// Upgraded sockets leave http's own bookkeeping, so server.close() would wait on them forever
function closeAll() {
  for (const s of raw) s.destroy();
  raw.clear();
  sockets.clear();
}

module.exports = { attach, stats, closeAll, frame, parseFrames, acceptKey, PATH, OP };
