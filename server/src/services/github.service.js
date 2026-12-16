// GitHub integration (unit 8: webhooks and external APIs).
// 1. Auto-close: a merged PR or a pushed commit that says "closes SYN-12" moves SYN-12 to Done.
// 2. Verify before done: Done only after the GitHub API shows the PR merged and its CI passing.
// Webhooks are authenticated by an HMAC signature and made idempotent with the delivery id.
const crypto = require('crypto');
const mongoose = require('mongoose');
const { Team, Task, User, GithubDelivery } = require('../models');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const signature = require('../github/signature');
const { findKeys } = require('../github/keys');
const gh = require('../github/client');
const activity = require('./activity.service');
const taskService = require('./task.service');
const cache = require('../utils/cache');

const { trusted } = mongoose;
const PASSING = ['success', 'neutral', 'skipped'];

// ---------------------------------------------------------------- connect a repository

function publicView(team, req) {
  const g = team.github || {};
  return {
    connected: Boolean(g.repo),
    repo: g.repo || '',
    requireVerification: Boolean(g.requireVerification),
    connectedAt: g.connectedAt || null,
    key: team.key || Team.deriveKey(team.name),
    webhookUrl: req ? `${req.protocol}://${req.get('host')}/api/github/webhook/${team._id}` : undefined,
    events: ['pull_request', 'push', 'check_run', 'check_suite'],
  };
}

/**
 * Connect (or update) the team's repository. A new connection, or rotateSecret, makes a new
 * signing secret, returned once in this response and never again (select:false on the model).
 */
async function connect(team, user, { repo, requireVerification, rotateSecret }, req) {
  const full = await Team.findById(team._id).select('+github.secret');
  const newRepo = String(repo).toLowerCase();
  const isNew = !full.github || !full.github.repo || full.github.repo !== newRepo;
  let secret;
  if (isNew || rotateSecret || !full.github.secret) {
    secret = crypto.randomBytes(24).toString('hex');
    full.github.secret = secret;
  }
  full.github.repo = newRepo;
  if (requireVerification !== undefined) full.github.requireVerification = Boolean(requireVerification);
  if (isNew) full.github.connectedAt = new Date();
  if (!full.key) full.key = Team.deriveKey(full.name);
  await full.save();

  const keyed = await taskService.ensureKeys(full._id); // older tasks get SYN-n keys now
  if (isNew) await activity.log({ team: full._id, actor: user._id, action: 'github.connected', meta: { repo: newRepo } });
  await cache.invalidateTeam(full._id);
  return { github: publicView(full, req), ...(secret ? { secret } : {}), keyedTasks: keyed };
}

async function disconnect(team, user) {
  const repo = team.github && team.github.repo;
  await Team.updateOne({ _id: team._id }, { $set: { 'github.repo': '', 'github.requireVerification': false, 'github.connectedAt': null }, $unset: { 'github.secret': 1 } });
  if (repo) await activity.log({ team: team._id, actor: user._id, action: 'github.disconnected', meta: { repo } });
  return { disconnected: true };
}

// ---------------------------------------------------------------- verification

// Read the CI checks for one commit and sum them up
async function readChecks(repo, sha) {
  const { check_runs: runs = [] } = await gh.getCheckRuns(repo, sha);
  const running = runs.filter((r) => r.status !== 'completed');
  const failed = runs.filter((r) => r.status === 'completed' && !PASSING.includes(r.conclusion));
  return { total: runs.length, running, failed };
}

function checksVerdict({ total, running, failed }) {
  if (failed.length) return { state: 'failed', reason: `${failed.length} of ${total} checks failed: ${failed.map((r) => r.name).join(', ')}` };
  if (running.length) return { state: 'pending', reason: `${running.length} of ${total} checks still running` };
  if (!total) return { state: 'verified', reason: 'Merged (this repository runs no checks)' };
  return { state: 'verified', reason: total === 1 ? 'Merged and its check passed' : `Merged and all ${total} checks passed` };
}

/**
 * Ask GitHub whether the task's work is really done: a merged PR (or a commit on the default
 * branch) that closes it, with every CI check passing. Saves the verdict on the task and moves
 * it to Done when verified. Never throws for a GitHub problem: it records it as the reason.
 */
async function verifyTask(task, team, { actor = null, trigger = 'manual' } = {}) {
  const repo = team.github && team.github.repo;
  if (!repo) throw new AppError('Connect a GitHub repository to this team first', 400, 'GITHUB_NOT_CONNECTED');
  const links = (task.github && task.github.links) || [];
  const prs = links.filter((l) => l.type === 'pr');
  const closingPrs = prs.filter((l) => l.closes);
  const commits = links.filter((l) => l.type === 'commit' && l.closes);

  let verdict = { state: 'failed', reason: `No pull request or commit mentions ${task.key} yet` };
  let proof = {};
  try {
    for (const link of closingPrs.length ? closingPrs : prs) {
      const pr = await gh.getPull(repo, link.number);
      Object.assign(link, { state: pr.state, merged: Boolean(pr.merged), mergedAt: pr.merged_at || null, headSha: pr.head && pr.head.sha, title: pr.title });
      if (!pr.merged) {
        verdict = { state: 'pending', reason: `PR #${pr.number} is not merged yet` };
        continue;
      }
      verdict = checksVerdict(await readChecks(repo, pr.head.sha));
      proof = { pr: pr.number, sha: pr.head.sha };
      if (verdict.state === 'verified') break;
    }
    if (verdict.state !== 'verified') {
      for (const c of commits) {
        verdict = checksVerdict(await readChecks(repo, c.sha));
        verdict.reason = verdict.reason.replace(/^Merged/, `Commit ${c.sha.slice(0, 7)} is on the default branch`);
        proof = { pr: null, sha: c.sha };
        if (verdict.state === 'verified') break;
      }
    }
  } catch (err) {
    verdict = { state: 'pending', reason: `${err.message}. Try Verify again in a moment` };
  }

  const before = task.github.verification ? task.github.verification.state : null;
  task.github.verification = { state: verdict.state, reason: verdict.reason, checkedAt: new Date(), pr: proof.pr || null, sha: proof.sha || '' };
  task.markModified('github');
  await task.save();

  if (verdict.state === 'verified' && task.status !== 'done') {
    const via = { via: 'github', pr: proof.pr || undefined, sha: proof.sha ? proof.sha.slice(0, 7) : undefined, trigger };
    await taskService.move(task, actor, { status: 'done' }, team, { meta: via });
  } else if (verdict.state === 'failed' && before !== 'failed' && task.status !== 'done') {
    await activity.log({ team: task.team, board: task.board, task: task._id, actor: actor ? actor._id : null, action: 'github.verification_failed', meta: { title: task.title, key: task.key, reason: verdict.reason } });
  } else {
    await activity.broadcast({ team: task.team, board: task.board, task: task._id, actor: actor ? actor._id : null, type: 'task.verification', meta: { title: task.title, key: task.key, state: verdict.state, reason: verdict.reason } });
  }
  await cache.invalidateTeam(task.team, task.board);
  return { verification: task.github.verification, status: task.status };
}

// Manual "Verify on GitHub" button
async function verifyFromUi(task, team, user) {
  const result = await verifyTask(task, team, { actor: user, trigger: 'manual' });
  return { ...result, task: await taskService.getOne(task) };
}

// ---------------------------------------------------------------- webhooks

// The Syncora member whose GitHub username made the change (or null)
async function memberFor(team, login) {
  if (!login) return null;
  const ids = team.members.map((m) => m.user);
  return User.findOne({ _id: trusted({ $in: ids }), githubLogin: String(login).toLowerCase() }).select('name avatarUrl githubLogin');
}

// Add or refresh one piece of evidence on a task; true when it is new
function upsertLink(task, link) {
  const same = (l) => l.type === link.type && (link.type === 'pr' ? l.number === link.number : l.sha === link.sha);
  const existing = task.github.links.find(same);
  if (existing) {
    Object.assign(existing, link, { closes: existing.closes || link.closes });
    return false;
  }
  task.github.links.push(link);
  return true;
}

async function tasksByKey(team, keys) {
  if (!keys.length) return [];
  return Task.find({ team: team._id, key: trusted({ $in: keys }) });
}

async function onPullRequest(team, body) {
  const pr = body.pull_request || {};
  const { action } = body;
  const { closes, mentions } = findKeys([pr.title, pr.body, pr.head && pr.head.ref], team.key);
  const tasks = await tasksByKey(team, [...closes, ...mentions]);
  const actor = await memberFor(team, pr.user && pr.user.login);
  const result = { linked: [], started: [], verified: [], failed: [], pending: [] };

  for (const task of tasks) {
    const isNew = upsertLink(task, {
      type: 'pr',
      number: pr.number,
      url: pr.html_url || '',
      title: String(pr.title || '').slice(0, 200),
      author: pr.user ? pr.user.login : '',
      state: pr.state || '',
      merged: Boolean(pr.merged),
      mergedAt: pr.merged_at || null,
      headSha: pr.head ? pr.head.sha : undefined,
      branch: pr.head ? pr.head.ref : '',
      closes: closes.includes(task.key),
      at: new Date(),
    });
    task.markModified('github');
    await task.save();
    if (isNew) {
      result.linked.push(task.key);
      await activity.log({ team: team._id, board: task.board, task: task._id, actor: actor ? actor._id : null, action: 'github.linked', meta: { title: task.title, key: task.key, kind: 'pr', pr: pr.number, githubLogin: pr.user && pr.user.login, closes: closes.includes(task.key) } });
    }
    // opening a PR for a To do task means work has started
    if (['opened', 'reopened', 'ready_for_review'].includes(action) && task.status === 'todo') {
      await taskService.move(task, actor, { status: 'in_progress' }, team, { meta: { via: 'github', pr: pr.number, githubLogin: pr.user && pr.user.login } });
      result.started.push(task.key);
    }
    if (action === 'closed' && pr.merged && closes.includes(task.key) && task.status !== 'done') {
      const { verification } = await verifyTask(task, team, { actor, trigger: 'pull_request' });
      result[verification.state === 'verified' ? 'verified' : verification.state].push(task.key);
    }
  }
  return result;
}

async function onPush(team, body) {
  const branch = String(body.ref || '').replace('refs/heads/', '');
  const isDefault = body.repository && branch === body.repository.default_branch;
  const result = { linked: [], verified: [], failed: [], pending: [] };
  for (const commit of (body.commits || []).slice(0, 50)) {
    const { closes, mentions } = findKeys([commit.message], team.key);
    const tasks = await tasksByKey(team, [...closes, ...mentions]);
    const login = commit.author && commit.author.username;
    const actor = await memberFor(team, login);
    for (const task of tasks) {
      const closing = closes.includes(task.key) && isDefault;
      const isNew = upsertLink(task, {
        type: 'commit',
        sha: commit.id,
        headSha: commit.id,
        url: commit.url || '',
        title: String(commit.message || '').split('\n')[0].slice(0, 200),
        author: login || '',
        branch,
        closes: closing,
        at: commit.timestamp ? new Date(commit.timestamp) : new Date(),
      });
      task.markModified('github');
      await task.save();
      if (isNew) {
        result.linked.push(task.key);
        await activity.log({ team: team._id, board: task.board, task: task._id, actor: actor ? actor._id : null, action: 'github.linked', meta: { title: task.title, key: task.key, kind: 'commit', sha: String(commit.id).slice(0, 7), githubLogin: login, closes: closing } });
      }
      if (closing && task.status !== 'done') {
        const { verification } = await verifyTask(task, team, { actor, trigger: 'push' });
        result[verification.state].push(task.key);
      }
    }
  }
  return result;
}

// CI finished on a commit: re-check every task whose evidence points at it
async function onChecksCompleted(team, sha) {
  const result = { verified: [], failed: [], pending: [] };
  if (!sha) return result;
  const tasks = await Task.find({ team: team._id, 'github.links.headSha': sha, status: trusted({ $ne: 'done' }) });
  for (const task of tasks) {
    const relevant = task.github.links.some((l) => l.headSha === sha && l.closes && (l.type === 'commit' || l.merged));
    if (!relevant) continue; // an open PR's CI finishing doesn't finish the task
    const { verification } = await verifyTask(task, team, { trigger: 'check_run' });
    result[verification.state].push(task.key);
  }
  return result;
}

async function dispatch(team, event, body) {
  switch (event) {
    case 'ping':
      return { pong: true, hookId: body.hook_id };
    case 'pull_request':
      return onPullRequest(team, body);
    case 'push':
      return onPush(team, body);
    case 'check_run':
      return body.action === 'completed' ? onChecksCompleted(team, body.check_run && body.check_run.head_sha) : { ignored: 'check still running' };
    case 'check_suite':
      return body.action === 'completed' ? onChecksCompleted(team, body.check_suite && body.check_suite.head_sha) : { ignored: 'suite still running' };
    default:
      return { ignored: `event ${event} is not used` };
  }
}

/**
 * POST /api/github/webhook/:teamId
 * 1. find the team and its secret  2. check the HMAC signature on the raw body
 * 3. record the delivery id (unique) so a retry is answered without repeating the work
 * 4. act on the event
 */
async function handleWebhook({ teamId, headers, rawBody, body }) {
  if (!mongoose.isValidObjectId(teamId) || String(teamId).length !== 24) throw new AppError('Invalid team id', 400, 'INVALID_ID');
  const team = await Team.findById(teamId).select('+github.secret');
  if (!team || !team.github || !team.github.repo) throw new AppError('No GitHub repository is connected to this team', 404, 'NOT_FOUND');
  if (!rawBody) throw new AppError('Send the webhook as application/json', 415, 'UNSUPPORTED_MEDIA_TYPE');
  if (!signature.verify(team.github.secret, rawBody, headers['x-hub-signature-256'])) {
    throw new AppError('Webhook signature does not match', 401, 'INVALID_SIGNATURE');
  }

  const event = String(headers['x-github-event'] || '');
  const deliveryId = String(headers['x-github-delivery'] || '');
  if (!event || !deliveryId) throw new AppError('X-GitHub-Event and X-GitHub-Delivery headers are required', 400, 'VALIDATION_ERROR');

  const repo = body && body.repository && String(body.repository.full_name || '').toLowerCase();
  if (repo && repo !== team.github.repo) return { ignored: `repository ${repo} is not connected to this team` };

  try {
    await GithubDelivery.create({ _id: deliveryId, team: team._id, event, action: (body && body.action) || '' });
  } catch (err) {
    if (err.code === 11000) return { duplicate: true, deliveryId }; // already handled: idempotent
    throw err;
  }

  try {
    const result = await dispatch(team, event, body || {});
    await GithubDelivery.updateOne({ _id: deliveryId }, { $set: { result } });
    logger.info('github webhook', { team: String(team._id), event, deliveryId });
    return { event, deliveryId, ...result };
  } catch (err) {
    // let GitHub's retry (or "Redeliver") try again
    await GithubDelivery.deleteOne({ _id: deliveryId });
    throw err;
  }
}

// ---------------------------------------------------------------- contribution stats

/**
 * Per member: tasks they finished, tasks GitHub verified, PRs merged and commits linked
 * (matched by their GitHub username), and the average hours from "In progress" to merge.
 * GitHub usernames no member has claimed get their own rows.
 */
async function contributors(team) {
  const teamId = team._id;
  const [doneByAssignee, prsByLogin, commitsByLogin, members] = await Promise.all([
    Task.aggregate([
      { $match: { team: teamId, status: 'done', assignee: { $ne: null } } },
      { $group: { _id: '$assignee', tasksDone: { $sum: 1 }, verified: { $sum: { $cond: [{ $eq: ['$github.verification.state', 'verified'] }, 1, 0] } } } },
    ]),
    Task.aggregate([
      { $match: { team: teamId } },
      { $unwind: '$github.links' },
      { $match: { 'github.links.type': 'pr', 'github.links.merged': true } },
      // one row per PR even when it closed several tasks
      { $group: { _id: { login: '$github.links.author', pr: '$github.links.number' }, mergedAt: { $first: '$github.links.mergedAt' }, startedAt: { $min: { $ifNull: ['$startedAt', '$createdAt'] } } } },
      { $group: { _id: '$_id.login', prsMerged: { $sum: 1 }, avgMs: { $avg: { $subtract: ['$mergedAt', '$startedAt'] } } } },
    ]),
    Task.aggregate([
      { $match: { team: teamId } },
      { $unwind: '$github.links' },
      { $match: { 'github.links.type': 'commit' } },
      { $group: { _id: { login: '$github.links.author', sha: '$github.links.sha' } } },
      { $group: { _id: '$_id.login', commits: { $sum: 1 } } },
    ]),
    User.find({ _id: trusted({ $in: team.members.map((m) => m.user) }) }).select('name avatarUrl githubLogin').lean(),
  ]);

  const rows = new Map();
  const blank = () => ({ tasksDone: 0, tasksVerified: 0, prsMerged: 0, commits: 0, avgHoursToMerge: null });
  for (const u of members) {
    rows.set(`u:${u._id}`, { user: { _id: u._id, name: u.name, avatarUrl: u.avatarUrl }, githubLogin: u.githubLogin || '', ...blank() });
  }
  const loginRow = (login) => {
    const member = members.find((u) => u.githubLogin && u.githubLogin === login);
    const k = member ? `u:${member._id}` : `g:${login}`;
    if (!rows.has(k)) rows.set(k, { user: null, githubLogin: login, ...blank() });
    return rows.get(k);
  };
  for (const r of doneByAssignee) {
    const row = rows.get(`u:${r._id}`);
    if (row) Object.assign(row, { tasksDone: r.tasksDone, tasksVerified: r.verified });
  }
  for (const r of prsByLogin.filter((x) => x._id)) {
    Object.assign(loginRow(r._id), { prsMerged: r.prsMerged, avgHoursToMerge: (r.avgMs ?? null) === null ? null : Math.round((r.avgMs / 36e5) * 10) / 10 });
  }
  for (const r of commitsByLogin.filter((x) => x._id)) loginRow(r._id).commits = r.commits;

  const items = [...rows.values()].sort((a, b) => b.tasksDone + b.prsMerged - (a.tasksDone + a.prsMerged) || a.githubLogin.localeCompare(b.githubLogin));
  return { items, repo: (team.github && team.github.repo) || '' };
}

module.exports = { connect, disconnect, publicView, verifyTask, verifyFromUi, handleWebhook, contributors };
