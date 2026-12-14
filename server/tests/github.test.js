const crypto = require('crypto');
const { api, auth, createTeamWithMembers, createTask } = require('./helpers');
const app = require('../src/app');
const gh = require('../src/github/client');
const { sign, verify } = require('../src/github/signature');
const { findKeys } = require('../src/github/keys');
const { Activity, GithubDelivery, Task } = require('../src/models');

const REPO = 'acme/app';
let server;
beforeAll((done) => {
  server = app.listen(0, () => {
    gh.setBaseUrl(`http://127.0.0.1:${server.address().port}/api/mock-github`); // real HTTP to the mock
    done();
  });
});
beforeEach(async () => {
  await api().delete('/api/mock-github/_state');
});
afterAll((done) => {
  gh.setBaseUrl(null);
  server.closeAllConnections();
  server.close(() => done());
});

const sha = () => crypto.randomBytes(20).toString('hex');
const repository = { full_name: REPO, default_branch: 'main' };

// a team with GitHub connected; members get GitHub usernames
async function connected({ requireVerification = false } = {}) {
  const ctx = await createTeamWithMembers();
  await api().patch('/api/auth/me').set(auth(ctx.owner.token)).send({ githubLogin: 'Owner-GH' });
  await api().patch('/api/auth/me').set(auth(ctx.member.token)).send({ githubLogin: 'member-gh' });
  const res = await api().put(`/api/teams/${ctx.team._id}/github`).set(auth(ctx.owner.token)).send({ repo: REPO, requireVerification });
  expect(res.status).toBe(200);
  return { ...ctx, secret: res.body.data.secret };
}

function hook(ctx, event, payload, { delivery = crypto.randomUUID(), secret = ctx.secret, signature } = {}) {
  const raw = JSON.stringify(payload);
  return api()
    .post(`/api/github/webhook/${ctx.team._id}`)
    .set('Content-Type', 'application/json')
    .set('X-GitHub-Event', event)
    .set('X-GitHub-Delivery', delivery)
    .set('X-Hub-Signature-256', signature === undefined ? sign(secret, raw) : signature)
    .send(raw);
}

async function mockPull(number, body) {
  return (await api().put(`/api/mock-github/_state/pulls/${REPO}/${number}`).send(body)).body;
}
const mockChecks = (head, runs) => api().put(`/api/mock-github/_state/checks/${REPO}/${head}`).send({ runs });

function prEvent(action, pr) {
  return { action, number: pr.number, pull_request: pr, repository };
}

async function reload(task) {
  return (await Task.findById(task._id)).toJSON();
}

describe('GitHub: units', () => {
  test('TC-61 HMAC signature: right secret and body pass, anything else fails', () => {
    const body = Buffer.from('{"a":1}');
    const s = sign('s3cret', body);
    expect(s).toMatch(/^sha256=[a-f0-9]{64}$/);
    expect(verify('s3cret', body, s)).toBe(true);
    expect(verify('other', body, s)).toBe(false);
    expect(verify('s3cret', Buffer.from('{"a":2}'), s)).toBe(false);
    expect(verify('s3cret', body, 'sha256=short')).toBe(false);
    expect(verify('s3cret', body, undefined)).toBe(false);
  });

  test('TC-62 closing keywords close; other mentions only link; other teams are ignored', () => {
    const r = findKeys(['Fixes syn-4 and closes SYN-7', 'see SYN-9, OUT-1', 'feat/SYN-12-login', 'Resolved: SYN-3'], 'SYN');
    expect(r.closes.sort()).toEqual(['SYN-3', 'SYN-4', 'SYN-7']);
    expect(r.mentions.sort()).toEqual(['SYN-12', 'SYN-9']);
  });
});

describe('GitHub: connect and task keys', () => {
  test('TC-63 tasks get team keys in order; a new team key comes from its name', async () => {
    const { owner, board, team } = await createTeamWithMembers();
    const a = await createTask(owner.token, board._id, { title: 'First task' });
    const b = await createTask(owner.token, board._id, { title: 'Second task' });
    expect(team.key).toBe('TES');
    expect([a.key, b.key]).toEqual(['TES-1', 'TES-2']);
  });

  test('TC-64 owner or admin connects; the secret is shown once; members cannot; bad repo is 400', async () => {
    const { owner, admin, member, team } = await createTeamWithMembers();
    expect((await api().put(`/api/teams/${team._id}/github`).set(auth(member.token)).send({ repo: REPO })).status).toBe(403);
    expect((await api().put(`/api/teams/${team._id}/github`).set(auth(owner.token)).send({ repo: 'not a repo' })).status).toBe(400);

    const first = await api().put(`/api/teams/${team._id}/github`).set(auth(admin.token)).send({ repo: 'Acme/App' });
    expect(first.status).toBe(200);
    expect(first.body.data.secret).toMatch(/^[a-f0-9]{48}$/);
    expect(first.body.data.github).toMatchObject({ connected: true, repo: 'acme/app', key: 'TES' });
    expect(first.body.data.github.webhookUrl).toMatch(new RegExp(`/api/github/webhook/${team._id}$`));

    // later reads never show it; changing a setting keeps the same secret
    const again = await api().put(`/api/teams/${team._id}/github`).set(auth(owner.token)).send({ repo: 'acme/app', requireVerification: true });
    expect(again.body.data.secret).toBeUndefined();
    const view = await api().get(`/api/teams/${team._id}/github`).set(auth(member.token));
    expect(view.body.data.github.requireVerification).toBe(true);
    expect(JSON.stringify(view.body)).not.toMatch(first.body.data.secret);
    const teamJson = await api().get(`/api/teams/${team._id}`).set(auth(owner.token));
    expect(JSON.stringify(teamJson.body)).not.toMatch(first.body.data.secret);

    expect((await api().delete(`/api/teams/${team._id}/github`).set(auth(member.token))).status).toBe(403);
    expect((await api().delete(`/api/teams/${team._id}/github`).set(auth(owner.token))).status).toBe(200);
    expect((await api().get(`/api/teams/${team._id}/github`).set(auth(owner.token))).body.data.github.connected).toBe(false);
  });

  test('TC-65 GitHub username on the profile is validated and stored lowercase', async () => {
    const { owner } = await createTeamWithMembers({ withBoard: false });
    expect((await api().patch('/api/auth/me').set(auth(owner.token)).send({ githubLogin: '-bad-' })).status).toBe(400);
    expect((await api().patch('/api/auth/me').set(auth(owner.token)).send({})).status).toBe(400);
    const ok = await api().patch('/api/auth/me').set(auth(owner.token)).send({ githubLogin: 'ChiragDawra' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.githubLogin).toBe('chiragdawra');
  });
});

describe('GitHub: webhooks', () => {
  test('TC-66 signature is required: missing or wrong is 401; unconnected team is 404; ping works', async () => {
    const ctx = await connected();
    expect((await hook(ctx, 'ping', { zen: 'hi' }, { signature: '' })).status).toBe(401);
    expect((await hook(ctx, 'ping', { zen: 'hi' }, { secret: 'wrong-secret' })).status).toBe(401);
    const pong = await hook(ctx, 'ping', { zen: 'hi', hook_id: 7, repository });
    expect(pong.status).toBe(200);
    expect(pong.body.data).toMatchObject({ event: 'ping', pong: true });

    const res = await api().post(`/api/github/webhook/${'a'.repeat(24)}`).set('X-GitHub-Event', 'ping').send({});
    expect(res.status).toBe(404);
  });

  test('TC-67 the same delivery twice is handled once (idempotent)', async () => {
    const ctx = await connected();
    const task = await createTask(ctx.owner.token, ctx.board._id, { title: 'Idempotent task' });
    const pr = await mockPull(5, { title: `Work (closes ${task.key})`, author: 'owner-gh', headSha: sha() });
    const first = await hook(ctx, 'pull_request', prEvent('opened', pr), { delivery: 'd-1' });
    expect(first.body.data.linked).toEqual([task.key]);
    const second = await hook(ctx, 'pull_request', prEvent('opened', pr), { delivery: 'd-1' });
    expect(second.status).toBe(200);
    expect(second.body.data).toEqual({ duplicate: true, deliveryId: 'd-1' });
    expect(await Activity.countDocuments({ action: 'github.linked' })).toBe(1);
    expect(await GithubDelivery.countDocuments({ _id: 'd-1' })).toBe(1);
  });

  test('TC-68 PR "closes KEY": opening starts the task; merging with green checks moves it to Done', async () => {
    const ctx = await connected();
    const task = await createTask(ctx.owner.token, ctx.board._id, { title: 'Auto close me' });
    const head = sha();
    let pr = await mockPull(12, { title: 'Filters', body: `Closes ${task.key}`, author: 'member-gh', headSha: head, branch: 'feat/filters' });
    await mockChecks(head, [{ name: 'lint' }, { name: 'test' }]);

    await hook(ctx, 'pull_request', prEvent('opened', pr));
    let t = await reload(task);
    expect(t.status).toBe('in_progress');
    expect(t.startedAt).toBeTruthy();
    expect(t.github.links[0]).toMatchObject({ type: 'pr', number: 12, author: 'member-gh', closes: true, branch: 'feat/filters' });

    pr = await mockPull(12, { merged: true });
    const res = await hook(ctx, 'pull_request', prEvent('closed', pr));
    expect(res.body.data.verified).toEqual([task.key]);
    t = await reload(task);
    expect(t.status).toBe('done');
    expect(t.github.verification).toMatchObject({ state: 'verified', pr: 12, sha: head, reason: 'Merged and all 2 checks passed' });

    // the move is logged as the member whose GitHub username opened the PR
    const moved = await Activity.findOne({ action: 'task.moved', 'meta.to': 'done' }).populate('actor', 'name');
    expect(moved.actor.name).toBe('Member');
    expect(moved.meta).toMatchObject({ via: 'github', pr: 12 });
  });

  test('TC-69 merged with a failing check stays out of Done with the reason; check_run after the fix closes it', async () => {
    const ctx = await connected();
    const task = await createTask(ctx.owner.token, ctx.board._id, { title: 'Needs green CI', status: 'in_progress' });
    const head = sha();
    await mockChecks(head, [{ name: 'lint', conclusion: 'success' }, { name: 'test', conclusion: 'failure' }]);
    const pr = await mockPull(3, { title: `fix ${task.key}`, author: 'someone-else', headSha: head, merged: true });

    const res = await hook(ctx, 'pull_request', prEvent('closed', pr));
    expect(res.body.data.failed).toEqual([task.key]);
    let t = await reload(task);
    expect(t.status).toBe('in_progress');
    expect(t.github.verification).toMatchObject({ state: 'failed', reason: '1 of 2 checks failed: test' });
    expect(await Activity.countDocuments({ action: 'github.verification_failed' })).toBe(1);

    // CI still running -> pending, not done
    await mockChecks(head, [{ name: 'lint', conclusion: 'success' }, { name: 'test', status: 'in_progress' }]);
    await hook(ctx, 'check_run', { action: 'completed', check_run: { head_sha: head }, repository });
    expect((await reload(task)).github.verification.state).toBe('pending');

    await mockChecks(head, [{ name: 'lint', conclusion: 'success' }, { name: 'test', conclusion: 'success' }]);
    const fixed = await hook(ctx, 'check_suite', { action: 'completed', check_suite: { head_sha: head }, repository });
    expect(fixed.body.data.verified).toEqual([task.key]);
    t = await reload(task);
    expect(t.status).toBe('done');
    // nobody in the team has that GitHub username: the activity has no actor
    const moved = await Activity.findOne({ action: 'task.moved', 'meta.to': 'done' });
    expect(moved.actor).toBeNull();
  });

  test('TC-70 push to the default branch with "fixes KEY" closes it; a feature branch only links', async () => {
    const ctx = await connected();
    const a = await createTask(ctx.owner.token, ctx.board._id, { title: 'Closed by a push' });
    const b = await createTask(ctx.owner.token, ctx.board._id, { title: 'Linked from a branch' });
    const c1 = sha();
    const c2 = sha();
    await mockChecks(c1, [{ name: 'ci' }]);
    await hook(ctx, 'push', { ref: 'refs/heads/feat/x', repository, commits: [{ id: c2, message: `wip, fixes ${b.key}`, author: { username: 'owner-gh' } }] });
    const res = await hook(ctx, 'push', { ref: 'refs/heads/main', repository, commits: [{ id: c1, message: `Add stats\n\nfixes ${a.key}`, author: { username: 'owner-gh' } }] });
    expect(res.body.data.verified).toEqual([a.key]);
    expect((await reload(a)).status).toBe('done');
    const tb = await reload(b);
    expect(tb.status).toBe('todo');
    expect(tb.github.links[0]).toMatchObject({ type: 'commit', sha: c2, closes: false, branch: 'feat/x' });
  });

  test("TC-71 another repository's events and another team's keys are ignored", async () => {
    const ctx = await connected();
    const task = await createTask(ctx.owner.token, ctx.board._id, { title: 'Stay as is' });
    const pr = await mockPull(8, { title: `closes ${task.key}`, headSha: sha(), merged: true });
    const res = await hook(ctx, 'pull_request', { ...prEvent('closed', pr), repository: { full_name: 'evil/fork' } });
    expect(res.body.data.ignored).toMatch(/not connected/);
    const res2 = await hook(ctx, 'pull_request', prEvent('opened', { ...pr, title: 'closes ABC-1' }));
    expect(res2.body.data.linked).toEqual([]);
    expect((await reload(task)).status).toBe('todo');
  });
});

describe('GitHub: verify before done', () => {
  test('TC-72 with verification on, dragging to Done is refused (409) until GitHub proves it', async () => {
    const ctx = await connected({ requireVerification: true });
    const task = await createTask(ctx.member.token, ctx.board._id, { title: 'Prove it first' });
    const move = await api().patch(`/api/tasks/${task._id}/move`).set(auth(ctx.owner.token)).send({ status: 'done' });
    expect(move.status).toBe(409);
    expect(move.body.error.code).toBe('VERIFICATION_REQUIRED');
    expect(move.body.error.message).toMatch(task.key);
    const born = await api().post(`/api/boards/${ctx.board._id}/tasks`).set(auth(ctx.owner.token)).send({ title: 'Born done', status: 'done' });
    expect(born.status).toBe(409);
    // other columns still move freely
    expect((await api().patch(`/api/tasks/${task._id}/move`).set(auth(ctx.owner.token)).send({ status: 'in_progress' })).status).toBe(200);
  });

  test('TC-73 "Verify on GitHub" explains why not, then moves the task once the PR is merged and green', async () => {
    const ctx = await connected({ requireVerification: true });
    const task = await createTask(ctx.member.token, ctx.board._id, { title: 'Verify me' });
    const none = await api().post(`/api/tasks/${task._id}/github/verify`).set(auth(ctx.member.token));
    expect(none.status).toBe(200);
    expect(none.body.data.verification).toMatchObject({ state: 'failed', reason: `No pull request or commit mentions ${task.key} yet` });

    const head = sha();
    await mockChecks(head, [{ name: 'test' }]);
    const pr = await mockPull(20, { title: `See ${task.key}`, author: 'member-gh', headSha: head });
    await hook(ctx, 'pull_request', prEvent('opened', pr)); // a mention links it but closes nothing
    const open = await api().post(`/api/tasks/${task._id}/github/verify`).set(auth(ctx.member.token));
    expect(open.body.data.verification).toMatchObject({ state: 'pending', reason: 'PR #20 is not merged yet' });

    await mockPull(20, { merged: true });
    const done = await api().post(`/api/tasks/${task._id}/github/verify`).set(auth(ctx.member.token));
    expect(done.body.data.task.status).toBe('done');
    expect(done.body.data.task.github.verification.state).toBe('verified');
    expect((await api().post(`/api/tasks/${task._id}/github/verify`).set(auth(ctx.outsider.token))).status).toBe(403);
  });

  test('TC-74 verify needs a connected repository', async () => {
    const { owner, board } = await createTeamWithMembers();
    const task = await createTask(owner.token, board._id);
    const res = await api().post(`/api/tasks/${task._id}/github/verify`).set(auth(owner.token));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('GITHUB_NOT_CONNECTED');
  });
});

describe('GitHub: contribution stats', () => {
  test('TC-75 per member: tasks done, verified, PRs merged, commits, and unclaimed usernames', async () => {
    const ctx = await connected();
    const a = await createTask(ctx.owner.token, ctx.board._id, { title: 'Member PR task', assignee: ctx.member.user._id });
    const b = await createTask(ctx.owner.token, ctx.board._id, { title: 'Stranger PR task' });
    const h1 = sha();
    const h2 = sha();
    await mockChecks(h1, [{ name: 'ci' }]);
    await mockChecks(h2, [{ name: 'ci' }]);
    await hook(ctx, 'pull_request', prEvent('closed', await mockPull(1, { title: `closes ${a.key}`, author: 'member-gh', headSha: h1, merged: true })));
    await hook(ctx, 'pull_request', prEvent('closed', await mockPull(2, { title: `closes ${b.key}`, author: 'stranger', headSha: h2, merged: true })));
    await hook(ctx, 'push', { ref: 'refs/heads/dev', repository, commits: [{ id: sha(), message: `${a.key} tidy`, author: { username: 'member-gh' } }] });

    const res = await api().get(`/api/teams/${ctx.team._id}/github/contributors`).set(auth(ctx.member.token));
    expect(res.status).toBe(200);
    expect(res.body.meta.repo).toBe(REPO);
    const member = res.body.data.find((r) => r.user && r.user.name === 'Member');
    expect(member).toMatchObject({ githubLogin: 'member-gh', tasksDone: 1, tasksVerified: 1, prsMerged: 1, commits: 1 });
    expect(member.avgHoursToMerge).toEqual(expect.any(Number));
    const stranger = res.body.data.find((r) => r.githubLogin === 'stranger');
    expect(stranger).toMatchObject({ user: null, prsMerged: 1 });
    expect((await api().get(`/api/teams/${ctx.team._id}/github/contributors`).set(auth(ctx.outsider.token))).status).toBe(403);
  });
});
