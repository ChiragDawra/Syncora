// Sign in with GitHub against the mock GitHub (GITHUB_MOCK=true, no GITHUB_CLIENT_ID).
// The code exchange is a real HTTP call from the app to its own /api/mock-github.
const { api, auth, createUserAndToken, createTeamWithMembers, PASSWORD } = require('./helpers');
const app = require('../src/app');
const gh = require('../src/github/client');
const { User, Activity, Team } = require('../src/models');

let server;
beforeAll((done) => {
  server = app.listen(0, () => {
    gh.setBaseUrl(`http://127.0.0.1:${server.address().port}/api/mock-github`);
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

// step 1: GET /api/auth/github -> the state (from the Location) and the cookie
async function begin(link) {
  const res = await api().get(`/api/auth/github${link ? `?link=${encodeURIComponent(link)}` : ''}`);
  const location = new URL(res.headers.location);
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('syncora_gh_oauth='));
  return { res, location, state: location.searchParams.get('state'), cookie: cookie && cookie.split(';')[0] };
}

// steps 2 and 3: "pick" an account on the mock page, then hit the callback like the browser would
async function signIn(login, { link, cookie: overrideCookie } = {}) {
  const { state, cookie } = await begin(link);
  const { code } = (await api().post('/api/mock-github/_state/oauth/code').send({ login })).body;
  const req = api().get(`/api/auth/github/callback?code=${code}&state=${encodeURIComponent(state)}`);
  const res = await (overrideCookie === null ? req : req.set('Cookie', overrideCookie || cookie));
  const location = new URL(res.headers.location);
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  return { res, location, token };
}

describe('Sign in with GitHub', () => {
  test('TC-81 config says enabled (mock); start sets an HttpOnly state cookie and 302s to the authorize page', async () => {
    const cfg = await api().get('/api/auth/github/config');
    expect(cfg.body.data).toEqual({ enabled: true, mock: true });

    const { res, location, state, cookie } = await begin();
    expect(res.status).toBe(302);
    expect(location.pathname).toBe('/api/mock-github/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('mock-client-id');
    expect(location.searchParams.get('scope')).toBe('read:user user:email');
    expect(location.searchParams.get('redirect_uri')).toMatch(/\/api\/auth\/github\/callback$/);
    expect(state.split('.')).toHaveLength(3); // a signed JWT
    const raw = res.headers['set-cookie'].join(';');
    expect(cookie).toMatch(/^syncora_gh_oauth=[a-f0-9]{32}$/);
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/SameSite=Lax/);
    expect(raw).toMatch(/Path=\/api\/auth\/github/);

    const page = await api().get(location.pathname + location.search);
    expect(page.status).toBe(200);
    expect(page.text).toMatch(/@chiragdawra/);
    const bad = await api().get('/api/mock-github/login/oauth/authorize?client_id=mock-client-id&redirect_uri=https://evil.example/cb');
    expect(bad.status).toBe(400); // the mock only sends people back to Syncora
  });

  test('TC-82 a new GitHub person gets a Syncora account with no password; signing in again finds the same account', async () => {
    const first = await signIn('new-dev');
    expect(first.res.status).toBe(302);
    expect(first.location.pathname).toBe('/auth/github');
    expect(first.token).toBeTruthy();
    expect(first.res.headers['set-cookie'].join(';')).toMatch(/syncora_gh_oauth=;.*Max-Age=0/); // cookie cleared

    const me = await api().get('/api/auth/me').set(auth(first.token));
    expect(me.status).toBe(200);
    expect(me.body.data.user).toMatchObject({ email: 'new-dev@example.com', githubLogin: 'new-dev', githubId: 1004 });
    const stored = await User.findById(me.body.data.user._id).select('+password');
    expect(stored.password).toBeUndefined();

    const again = await signIn('new-dev');
    const me2 = await api().get('/api/auth/me').set(auth(again.token));
    expect(me2.body.data.user._id).toBe(me.body.data.user._id);
    expect(await User.countDocuments({ githubId: 1004 })).toBe(1);

    // GitHub-only accounts can't be logged into with a password
    const pw = await api().post('/api/auth/login').send({ email: 'new-dev@example.com', password: PASSWORD });
    expect(pw.status).toBe(401);
    const change = await api().patch('/api/auth/me/password').set(auth(first.token)).send({ currentPassword: 'whatever12', newPassword: 'Another123' });
    expect(change.status).toBe(400);
    expect(change.body.error.code).toBe('PASSWORD_NOT_SET');
  });

  test('TC-83 the same verified email links the existing account, and the hand-typed username elsewhere is cleared', async () => {
    const existing = await createUserAndToken('owner@syncora.dev', 'Chirag');
    const other = await createUserAndToken('someone@t.dev', 'Someone');
    await api().patch('/api/auth/me').set(auth(other.token)).send({ githubLogin: 'chiragdawra' });

    const { token } = await signIn('chiragdawra');
    const me = await api().get('/api/auth/me').set(auth(token));
    expect(me.body.data.user._id).toBe(existing.user._id);
    expect(me.body.data.user.githubLogin).toBe('chiragdawra');
    expect(me.body.data.user.githubId).toBe(1001);
    expect((await User.findById(other.user._id)).githubLogin).toBe(''); // proven owner keeps the name

    // email + password still works for the same account
    const pw = await api().post('/api/auth/login').send({ email: 'owner@syncora.dev', password: PASSWORD });
    expect(pw.status).toBe(200);
    // and the linked username can't be retyped by hand
    const rename = await api().patch('/api/auth/me').set(auth(token)).send({ githubLogin: 'someone-else' });
    expect(rename.status).toBe(400);
    expect(rename.body.error.code).toBe('GITHUB_LINKED');
  });

  test('TC-84 a missing or wrong state cookie, a changed state, a used code and Cancel all go back to /login with a code', async () => {
    const noCookie = await signIn('chahat-demo', { cookie: null });
    expect(noCookie.location.pathname).toBe('/login');
    expect(noCookie.location.searchParams.get('github_error')).toBe('OAUTH_STATE_INVALID');

    const wrongCookie = await signIn('chahat-demo', { cookie: 'syncora_gh_oauth=00000000000000000000000000000000' });
    expect(wrongCookie.location.searchParams.get('github_error')).toBe('OAUTH_STATE_INVALID');

    const { state, cookie } = await begin();
    const tampered = await api().get(`/api/auth/github/callback?code=x&state=${state}x`).set('Cookie', cookie);
    expect(new URL(tampered.headers.location).searchParams.get('github_error')).toBe('OAUTH_STATE_INVALID');

    const s2 = await begin();
    const used = await api().get(`/api/auth/github/callback?code=not-a-real-code&state=${encodeURIComponent(s2.state)}`).set('Cookie', s2.cookie);
    expect(new URL(used.headers.location).searchParams.get('github_error')).toBe('GITHUB_OAUTH_FAILED');

    const s3 = await begin();
    const cancel = await api().get(`/api/auth/github/callback?error=access_denied&state=${encodeURIComponent(s3.state)}`).set('Cookie', s3.cookie);
    expect(new URL(cancel.headers.location).searchParams.get('github_error')).toBe('GITHUB_CANCELLED');
    expect(await User.countDocuments({})).toBe(0);
  });

  test('TC-85 Connect GitHub from Profile links the logged-in account; the same GitHub user on a second account is refused', async () => {
    const me = await createUserAndToken('me@t.dev', 'Me');
    const ticket = await api().post('/api/auth/github/link').set(auth(me.token));
    expect(ticket.status).toBe(200);
    const link = new URLSearchParams(ticket.body.data.url.split('?')[1]).get('link');

    const linked = await signIn('bhumika-demo', { link });
    expect(linked.location.pathname).toBe('/profile');
    expect(linked.location.searchParams.get('github')).toBe('linked');
    expect(linked.token).toBeNull(); // linking never hands out a new login token
    expect((await User.findById(me.user._id)).githubId).toBe(1002);

    const second = await createUserAndToken('second@t.dev', 'Second');
    const t2 = await api().post('/api/auth/github/link').set(auth(second.token));
    const refused = await signIn('bhumika-demo', { link: new URLSearchParams(t2.body.data.url.split('?')[1]).get('link') });
    expect(refused.location.pathname).toBe('/profile');
    expect(refused.location.searchParams.get('github_error')).toBe('GITHUB_ALREADY_LINKED');

    // a link ticket is not a login token
    const asLogin = await api().get('/api/auth/me').set(auth(link));
    expect(asLogin.status).toBe(401);
    const badTicket = await api().get('/api/auth/github?link=nonsense');
    expect(new URL(badTicket.headers.location).searchParams.get('github_error')).toBe('INVALID_TOKEN');
  });

  test('TC-86 repo picker lists my GitHub repositories; unlink needs a password', async () => {
    const me = await createUserAndToken('member@syncora.dev', 'Chahat');
    const { token } = await signIn('chahat-demo'); // email match links this account
    const repos = await api().get('/api/auth/github/repos').set(auth(token));
    expect(repos.status).toBe(200);
    expect(repos.body.data.map((r) => r.fullName)).toContain('syncora-demo/app');
    expect(repos.body.data[0]).toEqual(expect.objectContaining({ fullName: expect.any(String), private: false }));

    const unlink = await api().delete('/api/auth/github/link').set(auth(me.token));
    expect(unlink.status).toBe(200);
    expect(unlink.body.data.user.githubLogin).toBe('');
    expect(unlink.body.data.user.githubId).toBeUndefined();

    const gitOnly = await signIn('new-dev');
    const refused = await api().delete('/api/auth/github/link').set(auth(gitOnly.token));
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('PASSWORD_NOT_SET');
    const none = await api().get('/api/auth/github/repos').set(auth(me.token));
    expect(none.body.data).toEqual([]); // nothing linked, nothing to list
  });
});

describe('Collaborators join with GitHub', () => {
  test('TC-87 an admin invites a GitHub username with no account; that person joins the team the first time they sign in with GitHub', async () => {
    const { owner, member, team } = await createTeamWithMembers({ withBoard: false });
    const url = `/api/teams/${team._id}/members`;

    const res = await api().post(url).set(auth(owner.token)).send({ githubLogin: '@New-Dev' });
    expect(res.status).toBe(201);
    expect(res.body.data.invited).toEqual({ login: 'new-dev', role: 'member' }); // "@" dropped, lower-cased
    expect(res.body.data.team.githubInvites).toEqual([expect.objectContaining({ login: 'new-dev', role: 'member' })]);

    const again = await api().post(url).set(auth(owner.token)).send({ githubLogin: 'new-dev' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_INVITED');
    const notAdmin = await api().post(url).set(auth(member.token)).send({ githubLogin: 'someone' });
    expect(notAdmin.status).toBe(403);
    const bad = await api().post(url).set(auth(owner.token)).send({ githubLogin: 'not a login!' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].field).toBe('githubLogin');

    const signedIn = await signIn('new-dev');
    expect(new URLSearchParams(signedIn.location.hash.slice(1)).get('joined')).toBe('1');
    const view = await api().get(`/api/teams/${team._id}`).set(auth(signedIn.token));
    expect(view.status).toBe(200);
    expect(view.body.data.team.myRole).toBe('member');
    expect(view.body.data.team.githubInvites).toEqual([]); // the invite is used up
    expect(view.body.data.team.members.find((m) => m.user.githubLogin === 'new-dev')).toBeTruthy();
    const log = await Activity.findOne({ team: team._id, action: 'member.added', 'meta.via': 'github_invite' });
    expect(log.meta.login).toBe('new-dev');

    const later = await signIn('new-dev'); // signing in again joins nothing new
    expect(new URLSearchParams(later.location.hash.slice(1)).get('joined')).toBeNull();
  });

  test('TC-88 a GitHub username that already signed in is added at once; a hand-typed username is never trusted', async () => {
    const { owner, team } = await createTeamWithMembers({ withBoard: false });
    const url = `/api/teams/${team._id}/members`;
    const dev = await signIn('new-dev'); // has a Syncora account through GitHub

    const added = await api().post(url).set(auth(owner.token)).send({ githubLogin: 'new-dev', role: 'admin' });
    expect(added.status).toBe(201);
    expect(added.body.data.invited).toBeNull();
    const view = await api().get(`/api/teams/${team._id}`).set(auth(dev.token));
    expect(view.body.data.team.myRole).toBe('admin');
    const dup = await api().post(url).set(auth(owner.token)).send({ githubLogin: 'new-dev' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_MEMBER');

    // someone types "chahat-demo" as their username without signing in with GitHub: not matched
    const typed = await createUserAndToken('typer@t.dev', 'Typer');
    await api().patch('/api/auth/me').set(auth(typed.token)).send({ githubLogin: 'chahat-demo' });
    const invite = await api().post(url).set(auth(owner.token)).send({ githubLogin: 'chahat-demo' });
    expect(invite.status).toBe(201);
    expect(invite.body.data.invited).toEqual({ login: 'chahat-demo', role: 'member' });
    const typerView = await api().get(`/api/teams/${team._id}`).set(auth(typed.token));
    expect(typerView.status).toBe(403);

    // email still works the old way
    await createUserAndToken('later@t.dev', 'Later');
    const byEmail = await api().post(url).set(auth(owner.token)).send({ email: 'later@t.dev' });
    expect(byEmail.status).toBe(201);
    expect(byEmail.body.data.invited).toBeNull();
    const neither = await api().post(url).set(auth(owner.token)).send({});
    expect(neither.status).toBe(400);
  });

  test('TC-89 only the owner invites an admin; a cancelled invite is not claimed', async () => {
    const { owner, admin, team } = await createTeamWithMembers({ withBoard: false });
    const url = `/api/teams/${team._id}/members`;

    const asAdmin = await api().post(url).set(auth(admin.token)).send({ githubLogin: 'new-dev', role: 'admin' });
    expect(asAdmin.status).toBe(403);
    const ok = await api().post(url).set(auth(admin.token)).send({ githubLogin: 'new-dev' });
    expect(ok.status).toBe(201);

    const cancel = await api().delete(`/api/teams/${team._id}/invites/new-dev`).set(auth(admin.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.team.githubInvites).toEqual([]);
    const twice = await api().delete(`/api/teams/${team._id}/invites/new-dev`).set(auth(owner.token));
    expect(twice.status).toBe(404);

    const dev = await signIn('new-dev');
    expect(new URLSearchParams(dev.location.hash.slice(1)).get('joined')).toBeNull();
    const view = await api().get(`/api/teams/${team._id}`).set(auth(dev.token));
    expect(view.status).toBe(403);
  });
});

describe('One account for password and GitHub sign-in', () => {
  test('TC-90 linking from Profile folds a GitHub-only account into the password account, so GitHub sign-in opens the same account', async () => {
    // GitHub sign-in first (no matching email): a separate GitHub-only account that makes a team
    const ghOnly = await signIn('new-dev');
    const ghId = (await api().get('/api/auth/me').set(auth(ghOnly.token))).body.data.user._id;
    const ghTeam = (await api().post('/api/teams').set(auth(ghOnly.token)).send({ name: 'GH Team' })).body.data.team;

    // the person's real account (email + password) has a team the GitHub-only account is in
    const me = await createUserAndToken('me@t.dev', 'Me');
    const myTeam = (await api().post('/api/teams').set(auth(me.token)).send({ name: 'My Team' })).body.data.team;
    await api().post(`/api/teams/${myTeam._id}/members`).set(auth(me.token)).send({ email: 'new-dev@example.com' });

    const ticket = await api().post('/api/auth/github/link').set(auth(me.token));
    const link = new URLSearchParams(ticket.body.data.url.split('?')[1]).get('link');
    const linked = await signIn('new-dev', { link });
    expect(linked.location.searchParams.get('github')).toBe('linked');

    expect((await User.findById(me.user._id)).githubId).toBe(1004);
    const old = await User.findById(ghId);
    expect(old.isActive).toBe(false);
    expect(old.githubId).toBeUndefined();

    const gh = await Team.findById(ghTeam._id);
    expect(String(gh.owner)).toBe(me.user._id);
    expect(gh.members.map((m) => [String(m.user), m.role])).toEqual([[me.user._id, 'owner']]);
    const mine = await Team.findById(myTeam._id);
    expect(mine.members.map((m) => String(m.user))).toEqual([me.user._id]);

    // the old GitHub-only login stops working; GitHub sign-in now opens the password account
    expect((await api().get('/api/auth/me').set(auth(ghOnly.token))).status).toBe(401);
    const again = await signIn('new-dev');
    expect((await api().get('/api/auth/me').set(auth(again.token))).body.data.user._id).toBe(me.user._id);
    expect(await User.countDocuments({ githubId: 1004 })).toBe(1);
  });
});
