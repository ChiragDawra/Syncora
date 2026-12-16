// Sign in with GitHub (OAuth 2.0 authorization code flow) and linking GitHub to an account.
//   1. GET /api/auth/github            -> 302 to GitHub's authorize page with a signed state
//   2. GitHub -> GET /api/auth/github/callback?code&state
//   3. we swap the code for a token (server to server, with the client secret), read the
//      person's GitHub id, username and verified email, then log them in or link the account
// The GitHub token is used once and never stored. Unit 7 (auth flow) and 8 (third-party APIs).
const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../config/env');
const { User, Team, Task, Board, Comment, Activity, Notification, Presence } = require('../models');
const cache = require('../utils/cache');
const AppError = require('../utils/AppError');
const gh = require('../github/client');
const { signToken, signOauthState, verifyOauthState, verifyLinkTicket } = require('../utils/token');
const logger = require('../utils/logger');
const teamService = require('./team.service');

const SCOPES = 'read:user user:email';
const COOKIE = 'syncora_gh_oauth';

const enabled = () => Boolean(gh.oauthClientId());

function config() {
  return { enabled: enabled(), mock: enabled() && gh.oauthIsMock(), callbackUrl: env.githubCallbackUrl };
}

// Where the browser goes to sign in. In mock mode that's this server's pretend GitHub page,
// reached through the same origin as the app (the Vite proxy in development).
function authorizeBase() {
  if (gh.oauthIsMock()) return `${env.clientUrl}/api/mock-github`;
  return env.githubOauthUrl;
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

const cookieFlags = (maxAge) =>
  `Path=/api/auth/github; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${env.isProd ? '; Secure' : ''}`;

/** Step 1: build the GitHub URL and the cookie that ties the callback to this browser */
function start({ linkTicket } = {}) {
  if (!enabled()) throw new AppError('Sign in with GitHub is not set up on this server', 404, 'NOT_FOUND');
  let link;
  if (linkTicket) {
    try {
      link = verifyLinkTicket(linkTicket).sub;
    } catch {
      throw new AppError('That link has expired. Press Connect GitHub again.', 401, 'INVALID_TOKEN');
    }
  }
  const nonce = crypto.randomBytes(16).toString('hex');
  const state = signOauthState({ nonce, link });
  const params = new URLSearchParams({
    client_id: gh.oauthClientId(),
    redirect_uri: env.githubCallbackUrl,
    scope: SCOPES,
    state,
    allow_signup: 'true',
  });
  return { url: `${authorizeBase()}/login/oauth/authorize?${params}`, cookie: `${COOKIE}=${nonce}; ${cookieFlags(600)}` };
}

const clearCookie = () => `${COOKIE}=; ${cookieFlags(0)}`;

// GitHub's primary verified email, else any verified one, else none
function pickEmail(emails, fallback) {
  const list = Array.isArray(emails) ? emails : [];
  const verified = list.filter((e) => e && e.verified && e.email);
  const primary = verified.find((e) => e.primary) || verified[0];
  if (primary) return String(primary.email).toLowerCase();
  return fallback ? String(fallback).toLowerCase() : '';
}

// Someone who proved they own a GitHub username keeps it: the same username typed by hand on
// another account is cleared, so contribution stats can't be claimed by the wrong person
async function claimLogin(userId, login) {
  // operators built here, not from the request, so they're marked trusted (sanitizeFilter is on)
  await User.updateMany(
    { _id: mongoose.trusted({ $ne: userId }), githubLogin: login, githubId: mongoose.trusted({ $exists: false }) },
    { $set: { githubLogin: '' } }
  );
}

async function applyGithub(user, profile) {
  user.githubId = profile.id;
  user.githubLogin = profile.login;
  if (!user.githubLinkedAt) user.githubLinkedAt = new Date();
  if (!user.avatarUrl && profile.avatarUrl) user.avatarUrl = profile.avatarUrl;
  await user.save();
  await claimLogin(user._id, profile.login);
  return user;
}

const displayName = (p) => {
  const name = String(p.name || '').trim().slice(0, 60);
  return name.length >= 2 ? name : `${p.login} (GitHub)`.slice(0, 60);
};


// Move everything a GitHub-only account did onto the account it is being merged into, then turn
// the GitHub-only account off and free its GitHub id (the unique index allows one owner per id).
async function absorbAccount(from, into) {
  const fromId = from._id;
  const intoId = into._id;
  const teams = await Team.find({ 'members.user': fromId });
  for (const team of teams) {
    const fromRole = team.members.find((m) => m.user.equals(fromId)).role;
    const mine = team.members.find((m) => m.user.equals(intoId));
    if (mine) {
      const rank = { member: 0, admin: 1, owner: 2 };
      if (rank[fromRole] > rank[mine.role]) mine.role = fromRole;
      team.members = team.members.filter((m) => !m.user.equals(fromId));
    } else {
      team.members.find((m) => m.user.equals(fromId)).user = intoId;
    }
    if (team.owner.equals(fromId)) team.owner = intoId;
    await team.save();
    await cache.invalidateTeam(team._id);
  }
  await Team.updateMany({ owner: fromId }, { $set: { owner: intoId } });
  await Task.updateMany({ assignee: fromId }, { $set: { assignee: intoId } });
  await Task.updateMany({ createdBy: fromId }, { $set: { createdBy: intoId } });
  await Task.updateMany(
    { 'attachments.uploadedBy': fromId },
    { $set: { 'attachments.$[a].uploadedBy': intoId } },
    { arrayFilters: [{ 'a.uploadedBy': fromId }] }
  );
  await Board.updateMany({ createdBy: fromId }, { $set: { createdBy: intoId } });
  await Comment.updateMany({ author: fromId }, { $set: { author: intoId } });
  await Activity.updateMany({ actor: fromId }, { $set: { actor: intoId } });
  await Notification.updateMany({ user: fromId }, { $set: { user: intoId } });
  await Notification.updateMany({ actor: fromId }, { $set: { actor: intoId } });
  await Presence.deleteMany({ user: fromId });
  // turned off, so its old login token stops working (the auth middleware checks isActive)
  await User.updateOne({ _id: fromId }, { $set: { isActive: false, githubLogin: '' }, $unset: { githubId: 1, githubLinkedAt: 1 } });
}

/** Step 3: code -> GitHub profile -> Syncora user. Returns { mode, user, token? } */
// Teams that invited this GitHub username: join them now. A failure here never blocks sign-in.
async function joinInvitedTeams(user) {
  try {
    return await teamService.claimGithubInvites(user);
  } catch (err) {
    logger.warn('github invites could not be claimed', { user: String(user._id), err: err.message });
    return [];
  }
}

async function finish(req, { code, state }) {
  if (!enabled()) throw new AppError('Sign in with GitHub is not set up on this server', 404, 'NOT_FOUND');
  let payload;
  try {
    payload = verifyOauthState(String(state || ''));
  } catch {
    throw new AppError('The GitHub sign-in expired or was changed. Try again.', 400, 'OAUTH_STATE_INVALID');
  }
  const cookieNonce = readCookie(req, COOKIE);
  const a = Buffer.from(cookieNonce);
  const b = Buffer.from(String(payload.nonce || ''));
  if (!cookieNonce || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new AppError('This sign-in was started in another browser. Try again.', 400, 'OAUTH_STATE_INVALID');
  }
  if (!code) throw new AppError('GitHub did not send a sign-in code', 400, 'GITHUB_OAUTH_FAILED');

  const token = await gh.exchangeCode({ code: String(code), redirectUri: env.githubCallbackUrl });
  const [viewer, emails] = await Promise.all([gh.getViewer(token), gh.getViewerEmails(token).catch(() => [])]);
  if (!viewer || typeof viewer.id !== 'number' || !viewer.login) throw new AppError('GitHub sent an unexpected profile', 502, 'GITHUB_ERROR');
  const profile = {
    id: viewer.id,
    login: String(viewer.login).toLowerCase(),
    name: viewer.name,
    avatarUrl: viewer.avatar_url || '',
    email: pickEmail(emails, viewer.email), // GitHub only shows a public email once it's verified
  };

  const owner = await User.findOne({ githubId: profile.id });

  // Connect GitHub to the account that asked (from Profile)
  if (payload.link) {
    const user = await User.findById(payload.link);
    if (!user || !user.isActive) throw new AppError('Your Syncora account could not be found', 404, 'NOT_FOUND');
    let merged = false;
    if (owner && !owner._id.equals(user._id)) {
      // An account that only ever signed in with this GitHub user (no password) was made by
      // that GitHub sign-in. The person just proved they own both, so fold it into this one.
      // An account with its own password belongs to someone who can log in separately: refuse.
      const other = await User.findById(owner._id).select('+password');
      if (other.password) {
        throw new AppError(`@${profile.login} is already linked to another Syncora account`, 409, 'GITHUB_ALREADY_LINKED');
      }
      await absorbAccount(other, user);
      merged = true;
    }
    await applyGithub(user, profile);
    if (merged) logger.info('github-only account merged', { from: String(owner._id), into: String(user._id) });
    logger.info('github linked', { user: String(user._id), login: profile.login });
    return { mode: 'link', user, joined: await joinInvitedTeams(user) };
  }

  // Sign in: same GitHub id -> that account; else the same verified email -> link it; else new account
  let user = owner;
  if (!user && profile.email) user = await User.findByEmail(profile.email);
  if (user && !user.isActive) throw new AppError('This account is turned off', 403, 'FORBIDDEN');
  if (user && user.githubId && user.githubId !== profile.id) {
    throw new AppError('That email belongs to an account linked to a different GitHub user', 409, 'GITHUB_ALREADY_LINKED');
  }
  if (user) {
    await applyGithub(user, profile);
  } else {
    const email = profile.email || `${profile.id}+${profile.login}@users.noreply.github.com`; // GitHub's own no-reply form
    user = await User.create({ name: displayName(profile), email, githubId: profile.id, githubLogin: profile.login, githubLinkedAt: new Date(), avatarUrl: profile.avatarUrl });
    await claimLogin(user._id, profile.login);
  }
  return { mode: 'login', user, token: signToken(user._id), joined: await joinInvitedTeams(user) };
}

/** Remove the GitHub link. Only if the account has a password, or it couldn't log in again. */
async function unlink(userId) {
  const user = await User.findById(userId).select('+password');
  if (!user.githubId) return user;
  if (!user.password) throw new AppError('Set a password first: this account only signs in with GitHub', 400, 'PASSWORD_NOT_SET');
  user.githubId = undefined;
  user.githubLinkedAt = null;
  user.githubLogin = '';
  await user.save();
  return User.findById(userId);
}

/** Public repositories of the signed-in person's GitHub account, for the repo picker */
async function myRepos(user) {
  if (!user.githubLogin) return [];
  const repos = await gh.getUserRepos(user.githubLogin);
  return (Array.isArray(repos) ? repos : []).map((r) => ({
    fullName: String(r.full_name || '').toLowerCase(),
    description: r.description || '',
    private: Boolean(r.private),
    pushedAt: r.pushed_at || null,
  }));
}

module.exports = { config, start, finish, unlink, myRepos, clearCookie, pickEmail, COOKIE };
