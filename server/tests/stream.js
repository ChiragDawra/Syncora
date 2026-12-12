// Test helper: open the live stream over real HTTP and collect its events.
const http = require('http');

function openStream(server, ticket) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: `/api/realtime/stream?ticket=${encodeURIComponent(ticket)}` }, (res) => {
      const events = [];
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let i = buf.indexOf('\n\n');
        while (i >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = block
            .split('\n')
            .filter((l) => l.startsWith('data: '))
            .map((l) => l.slice(6))
            .join('\n');
          if (data) events.push(JSON.parse(data));
          i = buf.indexOf('\n\n');
        }
      });
      const waitFor = (pred, ms = 4000) =>
        new Promise((ok, fail) => {
          const started = Date.now();
          const tick = () => {
            const hit = events.find(pred);
            if (hit) return ok(hit);
            if (Date.now() - started > ms) return fail(new Error(`event not received; got ${events.map((e) => e.type).join(', ')}`));
            return setTimeout(tick, 20);
          };
          tick();
        });
      resolve({ res, events, waitFor, close: () => req.destroy() });
    });
    req.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { openStream, sleep };
