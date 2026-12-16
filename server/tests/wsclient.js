// Test helper: a tiny WebSocket client over a raw http upgrade (Node 20 has no stable
// global WebSocket). Sends masked frames like a browser; reads the server's unmasked frames.
const http = require('http');
const crypto = require('crypto');

function encode(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.from(payload);
  const mask = crypto.randomBytes(4);
  const header = data.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | data.length]) : Buffer.from([0x80 | opcode, 0x80 | 126, data.length >> 8, data.length & 0xff]);
  const body = Buffer.from(data);
  for (let i = 0; i < body.length; i += 1) body[i] ^= mask[i % 4];
  return Buffer.concat([header, mask, body]);
}

function decode(buffer) {
  const frames = [];
  let off = 0;
  while (buffer.length - off >= 2) {
    let len = buffer[off + 1] & 0x7f;
    let pos = off + 2;
    if (len === 126) {
      if (buffer.length < pos + 2) break;
      len = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (buffer.length < pos + 8) break;
      len = Number(buffer.readBigUInt64BE(pos));
      pos += 8;
    }
    if (buffer.length < pos + len) break;
    frames.push({ opcode: buffer[off] & 0x0f, masked: (buffer[off + 1] & 0x80) !== 0, payload: buffer.subarray(pos, pos + len) });
    off = pos + len;
  }
  return { frames, rest: buffer.subarray(off) };
}

function openWs(server, ticket, { key = crypto.randomBytes(16).toString('base64'), headers = {} } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: `/api/realtime/ws?ticket=${encodeURIComponent(ticket)}`,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', ...headers },
    });
    req.on('response', (res) => {
      res.resume();
      resolve({ refused: true, status: res.statusCode });
    });
    req.on('upgrade', (res, socket, head) => {
      const frames = [];
      const messages = [];
      let buf = Buffer.from(head || []);
      let closed = false;
      const take = () => {
        const { frames: got, rest } = decode(buf);
        buf = Buffer.from(rest);
        for (const f of got) {
          frames.push(f);
          if (f.opcode === 0x1) messages.push(JSON.parse(f.payload.toString('utf8')));
        }
      };
      take();
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        take();
      });
      socket.on('close', () => {
        closed = true;
      });
      socket.on('error', () => {});
      const waitFor = (pred, list = messages, ms = 4000) =>
        new Promise((ok, fail) => {
          const started = Date.now();
          const tick = () => {
            const hit = list.find(pred);
            if (hit) return ok(hit);
            if (Date.now() - started > ms) return fail(new Error(`not received; got ${messages.map((m) => m.type).join(', ')}`));
            return setTimeout(tick, 20);
          };
          tick();
        });
      resolve({
        refused: false,
        res,
        key,
        socket,
        frames,
        messages,
        waitFor,
        isClosed: () => closed,
        send: (opcode, payload) => socket.write(encode(opcode, payload)),
        raw: (bytes) => socket.write(bytes),
        close: () => socket.destroy(),
      });
    });
    req.on('error', reject);
    req.end();
  });
}

module.exports = { openWs, encode, decode };
