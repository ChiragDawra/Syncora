const { api, auth, createTeamWithMembers, createTask } = require('./helpers');
const { Notification } = require('../src/models');

const mine = (token, query = '') => api().get(`/api/notifications${query}`).set(auth(token));

describe('Notifications', () => {
  test('TC-47 assigning a task notifies the assignee, never yourself', async () => {
    const { owner, member, board } = await createTeamWithMembers();
    await createTask(owner.token, board._id, { title: 'Assigned to member', assignee: member.user._id });
    await createTask(owner.token, board._id, { title: 'Assigned to myself', assignee: owner.user._id });

    const m = await mine(member.token);
    expect(m.status).toBe(200);
    expect(m.body.data).toHaveLength(1);
    expect(m.body.data[0]).toMatchObject({ type: 'task.assigned', title: 'Assigned to member', read: false, actor: { name: 'Owner' } });
    expect(m.body.meta.unreadCount).toBe(1);
    expect((await mine(owner.token)).body.data).toHaveLength(0);
  });

  test('TC-48 reassigning through PATCH notifies the new assignee', async () => {
    const { owner, admin, board } = await createTeamWithMembers();
    const t = await createTask(owner.token, board._id);
    await api().patch(`/api/tasks/${t._id}`).set(auth(owner.token)).send({ assignee: admin.user._id });
    const res = await mine(admin.token);
    expect(res.body.data.map((n) => n.type)).toEqual(['task.assigned']);
  });

  test('TC-49 @mention notifies the mentioned member; creator and assignee get "commented"', async () => {
    const { owner, admin, member, board } = await createTeamWithMembers();
    const t = await createTask(admin.token, board._id, { title: 'Review me', assignee: member.user._id });
    await Notification.deleteMany({});
    await api().post(`/api/tasks/${t._id}/comments`).set(auth(member.token)).send({ text: '@Owner can you review this?' });

    const ownerN = (await mine(owner.token)).body.data;
    expect(ownerN).toHaveLength(1);
    expect(ownerN[0]).toMatchObject({ type: 'comment.mention', excerpt: '@Owner can you review this?' });
    expect((await mine(admin.token)).body.data.map((n) => n.type)).toEqual(['comment.added']); // creator
    expect((await mine(member.token)).body.data).toHaveLength(0); // the author
  });

  test('TC-50 finishing someone else\'s task notifies its creator', async () => {
    const { owner, member, board } = await createTeamWithMembers();
    const t = await createTask(owner.token, board._id, { title: 'Finish me' });
    await api().patch(`/api/tasks/${t._id}/move`).set(auth(member.token)).send({ status: 'done' });
    const res = await mine(owner.token);
    expect(res.body.data[0]).toMatchObject({ type: 'task.completed', title: 'Finish me', actor: { name: 'Member' } });
  });

  test('TC-51 unread filter, mark one read, mark all read', async () => {
    const { owner, member, board } = await createTeamWithMembers();
    await createTask(owner.token, board._id, { title: 'One', assignee: member.user._id });
    await createTask(owner.token, board._id, { title: 'Two', assignee: member.user._id });
    const list = (await mine(member.token)).body.data;
    const read = await api().patch(`/api/notifications/${list[0]._id}/read`).set(auth(member.token));
    expect(read.status).toBe(200);
    expect(read.body.data.notification.read).toBe(true);

    const unread = await mine(member.token, '?unread=true');
    expect(unread.body.data).toHaveLength(1);
    expect(unread.body.meta.unreadCount).toBe(1);

    const all = await api().post('/api/notifications/read-all').set(auth(member.token));
    expect(all.body.data.updated).toBe(1);
    expect((await mine(member.token)).body.meta.unreadCount).toBe(0);
  });

  test("TC-52 someone else's notification is 404, a bad id is 400, no login is 401", async () => {
    const { owner, member, board } = await createTeamWithMembers();
    await createTask(owner.token, board._id, { assignee: member.user._id });
    const [n] = (await mine(member.token)).body.data;
    expect((await api().patch(`/api/notifications/${n._id}/read`).set(auth(owner.token))).status).toBe(404);
    expect((await api().patch('/api/notifications/not-an-id/read').set(auth(member.token))).status).toBe(400);
    expect((await api().get('/api/notifications')).status).toBe(401);
    expect((await mine(member.token, '?unread=maybe')).status).toBe(400);
  });
});
