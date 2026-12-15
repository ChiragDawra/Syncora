// Minimal GitHub REST client: the two reads verification needs. Uses Node's built-in fetch,
// so no extra package. In mock mode the base URL points at this server's /api/mock-github,
// which answers the same paths, so the real code path runs in the demo and the tests.
const env = require('../config/env');
const AppError = require('../utils/AppError');

let baseOverride = null;
const REPO = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i;

// tests start the app on a random port and point the client at it
function setBaseUrl(url) {
  baseOverride = url ? url.replace(/\/$/, '') : null;
}
const baseUrl = () => baseOverride || env.githubApiUrl;

async function get(path) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'syncora', 'X-GitHub-Api-Version': '2022-11-28' };
  if (env.githubToken) headers.Authorization = `Bearer ${env.githubToken}`;
  let res;
  try {
    res = await fetch(`${baseUrl()}${path}`, { headers, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new AppError('Could not reach GitHub', 502, 'GITHUB_UNREACHABLE');
  }
  if (res.status === 404) throw new AppError('GitHub could not find that repository or pull request', 502, 'GITHUB_NOT_FOUND');
  if (!res.ok) throw new AppError(`GitHub answered ${res.status}`, 502, 'GITHUB_ERROR');
  return res.json();
}

function checkRepo(repo) {
  if (!REPO.test(repo)) throw new AppError('Repository must look like owner/name', 400, 'VALIDATION_ERROR');
  return repo;
}

// GET /repos/{owner}/{repo}/pulls/{number}
const getPull = (repo, number) => get(`/repos/${checkRepo(repo)}/pulls/${Number(number)}`);

// GET /repos/{owner}/{repo}/commits/{sha}/check-runs: CI results for one commit
const getCheckRuns = (repo, sha) => {
  if (!/^[a-f0-9]{7,40}$/i.test(String(sha))) throw new AppError('Not a commit sha', 400, 'VALIDATION_ERROR');
  return get(`/repos/${checkRepo(repo)}/commits/${sha}/check-runs?per_page=100`);
};

// --- Sign in with GitHub (OAuth) ----------------------------------------------------------
// The token exchange is on github.com, the user reads on api.github.com. In mock mode both
// are this server's /api/mock-github, so tests and the laptop demo run the same code.
// A real GITHUB_CLIENT_ID always wins, so real sign-in works even with GITHUB_MOCK on.
const oauthIsMock = () => env.githubMock && !env.githubClientId;
const oauthBase = () => (oauthIsMock() ? baseUrl() : env.githubOauthUrl);
const accountsBase = () => (oauthIsMock() ? baseUrl() : 'https://api.github.com');

async function send(url, { method = 'GET', token, body } = {}) {
  const headers = { Accept: 'application/json', 'User-Agent': 'syncora' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new AppError('Could not reach GitHub', 502, 'GITHUB_UNREACHABLE');
  }
  if (!res.ok) throw new AppError(`GitHub answered ${res.status}`, 502, 'GITHUB_ERROR');
  return res.json();
}

// POST https://github.com/login/oauth/access_token: one-time code -> access token
async function exchangeCode({ code, redirectUri }) {
  const data = await send(`${oauthBase()}/login/oauth/access_token`, {
    method: 'POST',
    body: { client_id: oauthClientId(), client_secret: oauthClientSecret(), code, redirect_uri: redirectUri },
  });
  // GitHub answers 200 with { error } for a bad or used code
  if (!data.access_token) throw new AppError('GitHub did not accept the sign-in code', 401, 'GITHUB_OAUTH_FAILED');
  return data.access_token;
}

// GET /user and /user/emails with the person's token (scopes read:user user:email)
const getViewer = (token) => send(`${accountsBase()}/user`, { token });
const getViewerEmails = (token) => send(`${accountsBase()}/user/emails`, { token });

// GET /users/{login}/repos: public repositories, newest push first, for the repo picker
function getUserRepos(login) {
  if (!/^[a-z0-9-]{1,39}$/i.test(String(login))) throw new AppError('Not a GitHub username', 400, 'VALIDATION_ERROR');
  const token = oauthIsMock() ? '' : env.githubToken;
  return send(`${accountsBase()}/users/${login}/repos?sort=pushed&per_page=30&type=owner`, { token });
}

// The mock signs everyone in with made-up app credentials, so no OAuth App is needed
const oauthClientId = () => env.githubClientId || (oauthIsMock() ? 'mock-client-id' : '');
const oauthClientSecret = () => (oauthIsMock() ? 'mock-client-secret' : env.githubClientSecret);

module.exports = { getPull, getCheckRuns, setBaseUrl, baseUrl, REPO, exchangeCode, getViewer, getViewerEmails, getUserRepos, oauthClientId, oauthIsMock };
