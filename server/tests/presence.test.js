const { api, auth, createTeamWithMembers, createTask } = require('./helpers');
const { Presence, Notification } = require('../src/models');

describe('Board presence ("Viewing now")', () => {
  test('TC-53 heartbeat lists viewers; leaving removes you', async () => {
    const { owner, member, board } = await createTeamWithMembers();
    const first = await api().post(`/api/boards/${board._id}/presence`).set(auth(owner.token));
    expect(first.status).toBe(200);
    expect(first.body.data.viewers.map((v) => v.name)).toEqual(['Owner']);

    await api().post(`/api/boards/${board._id}/presence`).set(auth(member.token));
    await api().post(`/api/boards/${board._id}/presence`).set(auth(owner.token)); // second beat: still one row
    const list = await api().get(`/api/boards/${board._id}/presence`).set(auth(member.token));
    expect(list.body.data.viewers.map((v) => v.name).sort()).toEqual(['Member', 'Owner']);
    expect(await Presence.countDocuments({ board: board._id })).toBe(2);

    await api().delete(`/api/boards/${board._id}/presence`).set(auth(owner.token));
    const after = await api().get(`/api/boards/${board._id}/presence`).set(auth(member.token));
    expect(after.body.data.viewers.map((v) => v.name)).toEqual(['Member']);
  });

  test('TC-54 a stale heartbeat does not count; outsiders get 403', async () => {
    const { member, outsider, board } = await createTeamWithMembers();
    await api().post(`/api/boards/${board._id}/presence`).set(auth(member.token));
    await Presence.updateMany({}, { $set: { lastSeen: new Date(Date.now() - 60 * 1000) } });
    const list = await api().get(`/api/boards/${board._id}/presence`).set(auth(member.token));
    expect(list.body.data.viewers).toHaveLength(0);
    expect((await api().post(`/api/boards/${board._id}/presence`).set(auth(outsider.token))).status).toBe(403);
  });

  test('TC-55 deleting a board also deletes its presence rows and notifications', async () => {
    const { owner, member, board } = await createTeamWithMembers();
    await createTask(owner.token, board._id, { assignee: member.user._id });
    await api().post(`/api/boards/${board._id}/presence`).set(auth(member.token));
    expect(await Notification.countDocuments({ board: board._id })).toBe(1);
    await api().delete(`/api/boards/${board._id}`).set(auth(owner.token));
    expect(await Presence.countDocuments({ board: board._id })).toBe(0);
    expect(await Notification.countDocuments({ board: board._id })).toBe(0);
  });
});
