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

module.exports = { getPull, getCheckRuns, setBaseUrl, baseUrl, REPO };
