/* GitHub demo with no public URL: plays the part of GitHub against your local API.
 * It sets up pull requests and CI results in the mock GitHub API (GITHUB_MOCK=true, which
 * npm run dev:memory turns on), then sends webhooks signed exactly the way GitHub signs them.
 * Keep the board open in the browser while it runs: tasks move on their own.
 *
 *   npm run demo:github              run every step with a short pause
 *   npm run demo:github -- --step    wait for Enter before each step (for the viva)
 *   npm run demo:github -- --reset   reset the demo data first (demo mode only)
 *   npm run demo:github -- --fast    no pauses
 */
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const readline = require('readline');
const { sign } = require('../src/github/signature');

const API = (process.env.SYNCORA_API || `http://127.0.0.1:${Number(process.env.PORT) || 5000}/api`).replace(/\/$/, '');
const REPO = 'syncora-demo/app';
const args = process.argv.slice(2);
const STEP = args.includes('--step');
const FAST = args.includes('--fast');
const RESET = args.includes('--reset');

const sha = () => crypto.randomBytes(20).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stepNo = 0;

async function pause(title) {
  stepNo += 1;
  console.log(`\n--- Step ${stepNo}: ${title}`);
  if (STEP) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await new Promise((r) => rl.question('    (press Enter) ', () => r(rl.close())));
  } else if (!FAST) {
    await sleep(1500);
  }
}

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

async function login() {
  const res = await call('POST', '/auth/login', { body: { email: 'owner@syncora.dev', password: 'Password123' } });
  if (res.status !== 200) throw new Error('Could not log in as owner@syncora.dev. Is this the seeded demo database? (npm run dev:memory -- --reseed)');
  return res.body.data.token;
}

// --- talk like GitHub ---------------------------------------------------------------------
let teamId;
let secret;

async function hook(event, payload, { delivery = crypto.randomUUID(), useSecret } = {}) {
  const raw = JSON.stringify(payload);
  const res = await fetch(`${API}/github/webhook/${teamId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Event': event,
      'X-GitHub-Delivery': delivery,
      'X-Hub-Signature-256': sign(useSecret || secret, raw),
      'User-Agent': 'GitHub-Hookshot/demo',
    },
    body: raw,
  });
  const body = await res.json().catch(() => ({}));
  const data = body.data || body.error || {};
  const summary = Object.entries(data)
    .filter(([k, v]) => !['event', 'deliveryId'].includes(k) && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v}`)
    .join(' | ');
  console.log(`    webhook ${event} -> ${res.status} ${summary}`);
  return { status: res.status, data, delivery };
}

const repository = { full_name: REPO, default_branch: 'main' };

async function setPull(number, pr) {
  const res = await call('PUT', `/mock-github/_state/pulls/${REPO}/${number}`, { body: pr });
  return res.body;
}
const setChecks = (headSha, runs) => call('PUT', `/mock-github/_state/checks/${REPO}/${headSha}`, { body: { runs } });

function prEvent(action, pr) {
  return {
    action,
    number: pr.number,
    pull_request: { number: pr.number, title: pr.title, body: pr.body, state: pr.state, merged: pr.merged, merged_at: pr.merged_at, html_url: pr.html_url, user: pr.user, head: pr.head },
    repository,
  };
}

async function taskStatus(token, task) {
  const res = await call('GET', `/tasks/${task._id}`, { token });
  const t = res.body.data.task;
  const v = (t.github && t.github.verification) || {};
  console.log(`    ${t.key} "${t.title}" is now: ${t.status}${v.state ? ` (verification: ${v.state}, ${v.reason})` : ''}`);
  return t;
}

async function main() {
  const mock = await call('GET', '/mock-github/_state').catch(() => ({ status: 0 }));
  if (mock.status === 0) throw new Error(`Cannot reach the API at ${API}. Start it first (npm run dev:memory).`);
  if (mock.status !== 200) throw new Error('The mock GitHub API is off. Start the server with GITHUB_MOCK=true (npm run dev:memory turns it on).');

  let token = await login();
  if (RESET) {
    const r = await call('POST', '/demo/reset', { token });
    if (r.status !== 200) throw new Error('Reset needs demo mode (DEMO_MODE=true, which npm run dev:memory turns on).');
    await call('DELETE', '/mock-github/_state');
    token = await login();
    console.log('Demo data reset.');
  }

  const teams = await call('GET', '/teams', { token });
  const team = (teams.body.data || []).find((t) => t.name === 'Syncora Core');
  if (!team) throw new Error('No "Syncora Core" team. Run with --reset, or reseed: npm run dev:memory -- --reseed');
  teamId = team._id;
  const boards = await call('GET', `/teams/${teamId}/boards`, { token });
  const board = boards.body.data.find((b) => b.name === 'Sprint 1');
  const list = await call('GET', `/boards/${board._id}/tasks?limit=100`, { token });
  const byTitle = (t) => list.body.data.find((x) => x.title === t);
  const filters = byTitle('Task filters, search and pagination');
  const boardPage = byTitle('Board page with three columns');
  const stats = byTitle('Board stats aggregation ($facet)');
  const uploads = byTitle('Multer upload with size and type limits');
  if (!filters || !boardPage || !stats || !uploads) throw new Error('The demo tasks were renamed or deleted. Run again with --reset.');
  if ([filters, boardPage, stats].some((t) => t.status === 'done')) {
    throw new Error('This demo already ran on this data. Run it again with --reset to start fresh: npm run demo:github -- --reset');
  }

  console.log(`API ${API}\nTeam "${team.name}", board "${board.name}". Open that board in the browser and watch.`);

  await pause(`Connect the team to ${REPO} with "verify before done" on`);
  const conn = await call('PUT', `/teams/${teamId}/github`, { token, body: { repo: REPO, requireVerification: true, rotateSecret: true } });
  secret = conn.body.data.secret;
  console.log(`    webhook URL: ${conn.body.data.github.webhookUrl}`);
  console.log(`    signing secret: shown once (${secret.slice(0, 6)}...), stored with select:false`);

  await pause('GitHub pings the new webhook');
  await hook('ping', { zen: 'Keep it logically awesome.', hook_id: 1, repository });

  await pause(`Chahat opens PR #43 "closes ${uploads.key}": a To do task starts by itself`);
  const p43 = await setPull(43, { title: `Multer upload limits (closes ${uploads.key})`, body: 'Size and type limits on uploads.', author: 'chahat-demo', headSha: sha(), branch: `feat/${uploads.key.toLowerCase()}-uploads` });
  await setChecks(p43.head.sha, [{ name: 'lint', status: 'in_progress' }, { name: 'test', status: 'queued' }]);
  await hook('pull_request', prEvent('opened', p43));
  await taskStatus(token, uploads);

  await pause(`Chirag opens PR #41 "closes ${filters.key}"; CI: lint passes, test fails`);
  const head41 = sha();
  let p41 = await setPull(41, { title: `Task filters and search (closes ${filters.key})`, body: `Adds ?status, ?q and pagination.\n\nCloses ${filters.key}`, author: 'chiragdawra', headSha: head41, branch: 'feat/task-filters' });
  await setChecks(head41, [{ name: 'lint', conclusion: 'success' }, { name: 'test', conclusion: 'failure' }]);
  await hook('pull_request', prEvent('opened', p41));

  await pause('Someone drags it to Done by hand: refused, GitHub has not proved it');
  const manual = await call('PATCH', `/tasks/${filters._id}/move`, { token, body: { status: 'done' } });
  console.log(`    PATCH /tasks/${filters.key}/move {status:"done"} -> ${manual.status} ${manual.body.error ? manual.body.error.code : ''}`);
  if (manual.body.error) console.log(`    ${manual.body.error.message}`);

  await pause('PR #41 is merged while the test job is still red: verification fails, task stays');
  p41 = await setPull(41, { merged: true, state: 'closed' });
  await hook('pull_request', prEvent('closed', p41));
  await taskStatus(token, filters);

  await pause('The test job is re-run and passes: GitHub sends check_run completed -> Done');
  await setChecks(head41, [{ name: 'lint', conclusion: 'success' }, { name: 'test', conclusion: 'success' }]);
  const delivery = crypto.randomUUID();
  await hook('check_run', { action: 'completed', check_run: { name: 'test', status: 'completed', conclusion: 'success', head_sha: head41 }, repository }, { delivery });
  await taskStatus(token, filters);

  await pause('GitHub retries the same delivery (same X-GitHub-Delivery id): ignored, no double work');
  await hook('check_run', { action: 'completed', check_run: { name: 'test', status: 'completed', conclusion: 'success', head_sha: head41 }, repository }, { delivery });

  await pause('A forged webhook signed with the wrong secret: refused with 401');
  await hook('pull_request', prEvent('closed', { ...p41, number: 99 }), { useSecret: 'not-the-real-secret' });

  await pause(`Bhumika's PR #42 "fixes ${boardPage.key}" passes CI and is merged -> Done`);
  const head42 = sha();
  let p42 = await setPull(42, { title: `Three-column board (fixes ${boardPage.key})`, body: 'Drag and drop columns.', author: 'bhumika-demo', headSha: head42, branch: 'feat/board-columns' });
  await setChecks(head42, [{ name: 'lint', conclusion: 'success' }, { name: 'test', conclusion: 'success' }, { name: 'build', conclusion: 'success' }]);
  await hook('pull_request', prEvent('opened', p42));
  p42 = await setPull(42, { merged: true, state: 'closed' });
  await hook('pull_request', prEvent('closed', p42));
  await taskStatus(token, boardPage);

  await pause(`Chahat pushes straight to main: "Add $facet stats, resolves ${stats.key}" -> Done`);
  const commit = sha();
  await setChecks(commit, [{ name: 'test', conclusion: 'success' }]);
  await hook('push', {
    ref: 'refs/heads/main',
    repository,
    commits: [{ id: commit, message: `Add $facet board stats\n\nresolves ${stats.key}`, url: `https://github.com/${REPO}/commit/${commit}`, author: { username: 'chahat-demo', name: 'Chahat' }, timestamp: new Date().toISOString() }],
  });
  await taskStatus(token, stats);

  await pause('Contribution stats per member (GET /teams/:id/github/contributors)');
  const c = await call('GET', `/teams/${teamId}/github/contributors`, { token });
  console.log('    member                 github          done  verified  PRs  commits  avg h to merge');
  for (const r of c.body.data) {
    const name = (r.user ? r.user.name : '(not in team)').padEnd(22);
    console.log(`    ${name} ${(r.githubLogin || '-').padEnd(15)} ${String(r.tasksDone).padStart(4)}  ${String(r.tasksVerified).padStart(8)}  ${String(r.prsMerged).padStart(3)}  ${String(r.commits).padStart(7)}  ${(r.avgHoursToMerge ?? null) === null ? '-' : r.avgHoursToMerge}`);
  }
  console.log('\nDone. Run again with --reset to start over.');
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
