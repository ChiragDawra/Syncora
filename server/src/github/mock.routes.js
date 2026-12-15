// Mock GitHub API (GITHUB_MOCK=true, never in production). Answers the same REST paths the
// client reads, from in-memory state, so the webhook -> verify -> Done flow can be shown on a
// laptop with no internet and no public URL. scripts/demo-github.js sets the state through
// the /_state routes, then sends signed webhooks just like GitHub would.
const router = require('express').Router();

const pulls = new Map(); // "owner/name#41" -> pull request
const checks = new Map(); // "owner/name@sha" -> [{ name, status, conclusion }]

const repoOf = (req) => `${req.params.owner}/${req.params.name}`.toLowerCase();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// --- the GitHub REST paths ---------------------------------------------------------------
router.get('/repos/:owner/:name/pulls/:number', (req, res) => {
  const pr = pulls.get(`${repoOf(req)}#${Number(req.params.number)}`);
  if (!pr) return res.status(404).json({ message: 'Not Found' });
  res.json(pr);
});

router.get('/repos/:owner/:name/commits/:sha/check-runs', (req, res) => {
  const runs = checks.get(`${repoOf(req)}@${req.params.sha}`) || [];
  res.json({ total_count: runs.length, check_runs: runs });
});

// The "html_url" of a mock PR: a plain page, so links in the app open something real
router.get('/:owner/:name/pull/:number', (req, res) => {
  const pr = pulls.get(`${repoOf(req)}#${Number(req.params.number)}`);
  if (!pr) return res.status(404).type('text').send('No such mock pull request');
  const runs = checks.get(`${repoOf(req)}@${pr.head.sha}`) || [];
  const status = pr.merged ? 'merged' : pr.state;
  res.type('html').send(
    `<!doctype html><meta charset="utf-8"><title>${esc(pr.title)}</title>` +
      '<body style="font-family:system-ui;max-width:640px;margin:40px auto;line-height:1.5">' +
      `<p style="color:#666">Mock GitHub · ${esc(repoOf(req))}</p>` +
      `<h1>${esc(pr.title)} <span style="color:#666">#${pr.number}</span></h1>` +
      `<p><b>${esc(status)}</b> · opened by ${esc(pr.user.login)} · branch ${esc(pr.head.ref)}</p>` +
      `<pre style="background:#f4f4f5;padding:12px;white-space:pre-wrap">${esc(pr.body)}</pre>` +
      `<h3>Checks on ${esc(pr.head.sha.slice(0, 7))}</h3><ul>${runs.map((r) => `<li>${esc(r.name)}: ${esc(r.conclusion || r.status)}</li>`).join('') || '<li>none</li>'}</ul>`
  );
});

// --- Sign in with GitHub (OAuth) -----------------------------------------------------------
// A pretend github.com sign-in page with four accounts. The first three match seeded Syncora
// users by email (so signing in links them); new-dev has an email Syncora hasn't seen, so it
// shows a brand new account being made.
const env = require('../config/env');
const crypto = require('crypto');

const ACCOUNTS = [
  { id: 1001, login: 'chiragdawra', name: 'Chirag Dawra', email: 'owner@syncora.dev' },
  { id: 1002, login: 'bhumika-demo', name: 'Bhumika', email: 'admin@syncora.dev' },
  { id: 1003, login: 'chahat-demo', name: 'Chahat', email: 'member@syncora.dev' },
  { id: 1004, login: 'new-dev', name: 'New Developer', email: 'new-dev@example.com' },
];
const account = (login) => ACCOUNTS.find((a) => a.login === String(login || '').toLowerCase());
const codes = new Map(); // one-time code -> { login, expires }
const tokens = new Map(); // access token -> login

function issueCode(login) {
  const code = crypto.randomBytes(10).toString('hex');
  codes.set(code, { login, expires: Date.now() + 10 * 60 * 1000 });
  return code;
}

// Only Syncora's own callback, so this page can't be used to bounce people anywhere else
const okRedirect = (uri) => uri === env.githubCallbackUrl;

router.get('/login/oauth/authorize', (req, res) => {
  const { client_id: clientId, redirect_uri: redirectUri, state } = req.query;
  if (clientId !== 'mock-client-id' || !okRedirect(redirectUri)) {
    return res.status(400).type('text').send('Mock GitHub: unknown app or callback URL');
  }
  const pick = (login) => `${req.baseUrl}/login/oauth/pick?${new URLSearchParams({ login, state: state || '' })}`;
  const cancel = `${redirectUri}?${new URLSearchParams({ error: 'access_denied', state: state || '' })}`;
  res.type('html').send(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign in to GitHub (mock)</title>' +
      '<body style="font-family:system-ui;max-width:420px;margin:48px auto;padding:0 16px;line-height:1.5;color:#1f2328">' +
      '<p style="color:#666;font-size:13px">Mock GitHub · for the laptop demo, no real GitHub account needed</p>' +
      '<h1 style="font-size:22px">Authorize Syncora</h1>' +
      '<p>Syncora wants to read your GitHub profile and verified email (<code>read:user user:email</code>). Pick who to sign in as:</p>' +
      ACCOUNTS.map(
        (a) =>
          `<a href="${esc(pick(a.login))}" style="display:block;padding:12px 14px;margin:8px 0;border:1px solid #d0d7de;border-radius:8px;text-decoration:none;color:inherit">` +
          `<b>@${esc(a.login)}</b> · ${esc(a.name)}<br><span style="color:#666;font-size:13px">${esc(a.email)}</span></a>`
      ).join('') +
      `<p><a href="${esc(cancel)}" style="color:#666">Cancel</a></p>`
  );
});

// The "Authorize" press: make a one-time code and send the browser back to Syncora
router.get('/login/oauth/pick', (req, res) => {
  const a = account(req.query.login);
  if (!a) return res.status(400).type('text').send('Mock GitHub: unknown account');
  res.redirect(302, `${env.githubCallbackUrl}?${new URLSearchParams({ code: issueCode(a.login), state: String(req.query.state || '') })}`);
});

// Server to server: code -> token. Like GitHub, a bad code is a 200 with { error }.
router.post('/login/oauth/access_token', (req, res) => {
  const b = req.body || {};
  const entry = codes.get(String(b.code || ''));
  codes.delete(String(b.code || '')); // a code works once
  if (b.client_id !== 'mock-client-id' || b.client_secret !== 'mock-client-secret') return res.json({ error: 'incorrect_client_credentials' });
  if (!entry || entry.expires < Date.now()) return res.json({ error: 'bad_verification_code' });
  const token = `mock_${crypto.randomBytes(12).toString('hex')}`;
  tokens.set(token, entry.login);
  res.json({ access_token: token, token_type: 'bearer', scope: 'read:user,user:email' });
});

const viewer = (req) => account(tokens.get(String(req.get('authorization') || '').replace(/^Bearer /, '')));

router.get('/user', (req, res) => {
  const a = viewer(req);
  if (!a) return res.status(401).json({ message: 'Bad credentials' });
  res.json({ id: a.id, login: a.login, name: a.name, email: null, avatar_url: '' });
});

router.get('/user/emails', (req, res) => {
  const a = viewer(req);
  if (!a) return res.status(401).json({ message: 'Bad credentials' });
  res.json([{ email: a.email, primary: true, verified: true, visibility: null }]);
});

// Public repositories for the repo picker
router.get('/users/:login/repos', (req, res) => {
  const a = account(req.params.login);
  if (!a) return res.status(404).json({ message: 'Not Found' });
  const now = Date.now();
  const repo = (full, description, hoursAgo) => ({ full_name: full, description, private: false, pushed_at: new Date(now - hoursAgo * 3600e3).toISOString() });
  res.json([
    repo('syncora-demo/app', 'The demo repository the GitHub demo script uses', 1),
    repo(`${a.login}/syncora`, 'Team task board (MERN)', 5),
    repo(`${a.login}/portfolio`, 'Personal site', 72),
  ]);
});

// --- state for the demo script and tests ---------------------------------------------------
router.get('/_state', (_req, res) => res.json({ mock: true, pulls: [...pulls.values()], checks: Object.fromEntries(checks) }));

router.put('/_state/pulls/:owner/:name/:number', (req, res) => {
  const repo = repoOf(req);
  const number = Number(req.params.number);
  const b = req.body || {};
  const prev = pulls.get(`${repo}#${number}`) || {};
  const base = `${req.protocol}://${req.get('host')}${req.baseUrl}`;
  const pr = {
    number,
    title: b.title ?? prev.title ?? `Pull request ${number}`,
    body: b.body ?? prev.body ?? '',
    state: b.state ?? prev.state ?? 'open',
    merged: b.merged ?? prev.merged ?? false,
    merged_at: b.merged ? b.merged_at || prev.merged_at || new Date().toISOString() : null,
    html_url: `${base}/${repo}/pull/${number}`,
    user: { login: b.author ?? (prev.user && prev.user.login) ?? 'octocat' },
    head: { sha: b.headSha ?? (prev.head && prev.head.sha), ref: b.branch ?? (prev.head && prev.head.ref) ?? `pr-${number}` },
    merge_commit_sha: b.mergeSha ?? prev.merge_commit_sha ?? null,
  };
  if (pr.merged) pr.state = 'closed';
  pulls.set(`${repo}#${number}`, pr);
  res.json(pr);
});

router.put('/_state/checks/:owner/:name/:sha', (req, res) => {
  const runs = (Array.isArray(req.body && req.body.runs) ? req.body.runs : []).map((r) => ({
    name: String(r.name || 'ci'),
    status: r.status || 'completed',
    conclusion: r.status && r.status !== 'completed' ? null : r.conclusion || 'success',
  }));
  checks.set(`${repoOf(req)}@${req.params.sha}`, runs);
  res.json({ total_count: runs.length, check_runs: runs });
});

// tests: skip the HTML page and get a code for an account straight away
router.post('/_state/oauth/code', (req, res) => {
  const a = account(req.body && req.body.login);
  if (!a) return res.status(400).json({ message: 'unknown account' });
  res.json({ code: issueCode(a.login) });
});

router.delete('/_state', (_req, res) => {
  pulls.clear();
  checks.clear();
  codes.clear();
  tokens.clear();
  res.json({ reset: true });
});

module.exports = router;
