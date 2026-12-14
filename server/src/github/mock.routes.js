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

router.delete('/_state', (_req, res) => {
  pulls.clear();
  checks.clear();
  res.json({ reset: true });
});

module.exports = router;
