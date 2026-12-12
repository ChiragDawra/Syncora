const { api, auth, createTeamWithMembers, createTask } = require('./helpers');
const { openStream, sleep } = require('./stream');
const app = require('../src/app');

let server;
const streams = [];
beforeAll((done) => {
  server = app.listen(0, () => done());
});
afterEach(() => {
  streams.splice(0).forEach((s) => s.close());
});
afterAll((done) => {
  server.closeAllConnections();
  server.close(() => done());
});

async function streamFor(token) {
  const t = await api().post('/api/realtime/ticket').set(auth(token));
  const s = await openStream(server, t.body.data.ticket);
  streams.push(s);
  await s.waitFor((e) => e.type === 'ready');
  return s;
}

describe('Realtime (Server-Sent Events)', () => {
  test('TC-41 ticket needs a login and lasts 60 s', async () => {
    const { member } = await createTeamWithMembers({ withBoard: false });
    expect((await api().post('/api/realtime/ticket')).status).toBe(401);
    const res = await api().post('/api/realtime/ticket').set(auth(member.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ expiresIn: 60, ticket: expect.any(String) });
  });

  test('TC-42 stream refuses a missing ticket, a login token, and a ticket used as a login token', async () => {
    const { member } = await createTeamWithMembers({ withBoard: false });
    expect((await api().get('/api/realtime/stream')).status).toBe(401);
    expect((await api().get(`/api/realtime/stream?ticket=${member.token}`)).status).toBe(401);
    const ticket = (await api().post('/api/realtime/ticket').set(auth(member.token))).body.data.ticket;
    const asLogin = await api().get('/api/auth/me').set(auth(ticket));
    expect(asLogin.status).toBe(401);
  });

  test('TC-43 team members get board events live, an outsider does not', async () => {
    const { owner, member, outsider, board } = await createTeamWithMembers();
    const memberStream = await streamFor(member.token);
    const outsiderStream = await streamFor(outsider.token);
    expect(memberStream.res.headers['content-type']).toMatch(/text\/event-stream/);

    const task = await createTask(owner.token, board._id, { title: 'Live task' });
    const created = await memberStream.waitFor((e) => e.type === 'task.created');
    expect(created).toMatchObject({ board: board._id, task: task._id, actor: { name: 'Owner' }, meta: { title: 'Live task' } });

    await api().patch(`/api/tasks/${task._id}/move`).set(auth(owner.token)).send({ status: 'done' });
    const moved = await memberStream.waitFor((e) => e.type === 'task.moved');
    expect(moved.meta).toMatchObject({ from: 'todo', to: 'done' });

    await sleep(150);
    expect(outsiderStream.events.filter((e) => e.type !== 'ready')).toHaveLength(0);
  });

  test('TC-44 reordering inside a column is broadcast without an activity entry', async () => {
    const { owner, member, team, board } = await createTeamWithMembers();
    const a = await createTask(owner.token, board._id, { title: 'First card' });
    await createTask(owner.token, board._id, { title: 'Second card' });
    const s = await streamFor(member.token);
    await api().patch(`/api/tasks/${a._id}/move`).set(auth(owner.token)).send({ status: 'todo', position: 2 });
    await s.waitFor((e) => e.type === 'task.reordered' && e.task === a._id);
    const log = await api().get(`/api/teams/${team._id}/activity`).set(auth(owner.token));
    expect(log.body.data.some((x) => x.action === 'task.moved')).toBe(false);
  });

  test('TC-45 a notification goes only to its owner', async () => {
    const { owner, admin, member, board } = await createTeamWithMembers();
    const memberStream = await streamFor(member.token);
    const adminStream = await streamFor(admin.token);
    await createTask(owner.token, board._id, { title: 'For the member', assignee: member.user._id });
    const n = await memberStream.waitFor((e) => e.type === 'notification');
    expect(n.notification).toMatchObject({ type: 'task.assigned', title: 'For the member', actor: { name: 'Owner' } });
    await sleep(150);
    expect(adminStream.events.some((e) => e.type === 'notification')).toBe(false);
  });

  test('TC-46 someone added to a team starts receiving its events on the open stream', async () => {
    const { owner, outsider, team, board } = await createTeamWithMembers();
    const s = await streamFor(outsider.token);
    await api().post(`/api/teams/${team._id}/members`).set(auth(owner.token)).send({ email: 'outsider@t.dev' });
    await s.waitFor((e) => e.type === 'member.added');
    await createTask(owner.token, board._id, { title: 'Now visible' });
    await s.waitFor((e) => e.type === 'task.created');

    await api().delete(`/api/teams/${team._id}/members/${outsider.user._id}`).set(auth(owner.token));
    await s.waitFor((e) => e.type === 'member.removed');
    const before = s.events.length;
    await createTask(owner.token, board._id, { title: 'Hidden again' });
    await sleep(150);
    expect(s.events.slice(before).some((e) => e.type === 'task.created')).toBe(false);
  });
});
