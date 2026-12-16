const crypto = require('crypto');
const { api, auth, createTeamWithMembers, createTask } = require('./helpers');
const { openWs } = require('./wsclient');
const { sleep } = require('./stream');
const app = require('../src/app');
const ws = require('../src/realtime/ws');
const { lookup } = require('../src/realtime/accounts');

let server;
const sockets = [];
beforeAll((done) => {
  server = app.listen(0, () => done());
  ws.attach(server, lookup);
});
afterEach(() => {
  sockets.splice(0).forEach((s) => s.close && s.close());
});
afterAll((done) => {
  ws.closeAll();
  server.closeAllConnections();
  server.close(() => done());
});

async function ticketFor(token) {
  return (await api().post('/api/realtime/ticket').set(auth(token))).body.data.ticket;
}
async function wsFor(token) {
  const c = await openWs(server, await ticketFor(token));
  sockets.push(c);
  return c;
}

describe('Live feed over WebSockets (hand-written RFC 6455)', () => {
  test('TC-76 handshake answers 101 with the RFC accept key, then a ready message', async () => {
    const { member } = await createTeamWithMembers({ withBoard: false });
    const c = await wsFor(member.token);
    expect(c.refused).toBe(false);
    expect(c.res.statusCode).toBe(101);
    const expected = crypto.createHash('sha1').update(`${c.key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    expect(c.res.headers['sec-websocket-accept']).toBe(expected);
    const ready = await c.waitFor((m) => m.type === 'ready');
    expect(ready.transport).toBe('websocket');
    expect(ws.stats().connections).toBeGreaterThanOrEqual(1);
  });

  test('TC-77 refuses a missing or wrong ticket, a login token, and a bad handshake', async () => {
    const { member } = await createTeamWithMembers({ withBoard: false });
    expect((await openWs(server, '')).status).toBe(401);
    expect((await openWs(server, member.token)).status).toBe(401); // a login JWT is not a ticket
    const ticket = await ticketFor(member.token);
    expect((await openWs(server, ticket, { headers: { 'Sec-WebSocket-Version': '8' } })).status).toBe(400);
  });

  test('TC-78 team events reach members only; a teammate sees a task created live', async () => {
    const { owner, member, outsider, board } = await createTeamWithMembers();
    const mine = await wsFor(member.token);
    const theirs = await wsFor(outsider.token);
    await mine.waitFor((m) => m.type === 'ready');
    await theirs.waitFor((m) => m.type === 'ready');

    const task = await createTask(owner.token, board._id, { title: 'Live over a socket' });
    const evt = await mine.waitFor((m) => m.type === 'task.created');
    expect(evt).toMatchObject({ task: task._id, actor: { name: 'Owner' }, meta: { title: 'Live over a socket' } });
    await sleep(200);
    expect(theirs.messages.some((m) => m.type === 'task.created')).toBe(false);
  });

  test('TC-79 answers ping with pong, {"type":"ping"} with a pong message, and close with close', async () => {
    const { member } = await createTeamWithMembers({ withBoard: false });
    const c = await wsFor(member.token);
    await c.waitFor((m) => m.type === 'ready');

    c.send(0x9, Buffer.from('hi'));
    const pong = await c.waitFor((f) => f.opcode === 0xa, c.frames);
    expect(pong.payload.toString()).toBe('hi');
    expect(pong.masked).toBe(false); // server frames are never masked

    c.send(0x1, Buffer.from(JSON.stringify({ type: 'ping' })));
    await c.waitFor((m) => m.type === 'pong');

    const before = ws.stats().connections;
    c.send(0x8, Buffer.from([0x03, 0xe8])); // 1000 normal closure
    const close = await c.waitFor((f) => f.opcode === 0x8, c.frames);
    expect(close.payload.readUInt16BE(0)).toBe(1000);
    await sleep(100);
    expect(ws.stats().connections).toBe(before - 1);
  });

  test('TC-80 an unmasked frame from the client is a protocol error (close 1002)', async () => {
    const { member } = await createTeamWithMembers({ withBoard: false });
    const c = await wsFor(member.token);
    await c.waitFor((m) => m.type === 'ready');
    c.raw(Buffer.from([0x81, 0x02, 0x68, 0x69])); // "hi" with no mask
    const close = await c.waitFor((f) => f.opcode === 0x8, c.frames);
    expect(close.payload.readUInt16BE(0)).toBe(1002);
  });
});
