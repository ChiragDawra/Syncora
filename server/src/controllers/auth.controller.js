// Controllers stay thin: read req, call a service, send the response.
const asyncHandler = require('../utils/asyncHandler');
const { ok, created } = require('../utils/ApiResponse');
const AppError = require('../utils/AppError');
const authService = require('../services/auth.service');
const githubAuth = require('../services/githubAuth.service');
const env = require('../config/env');
const logger = require('../utils/logger');
const { signLinkTicket, verifyOauthState } = require('../utils/token');
const { relativeName } = require('../middleware/upload');

exports.register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  created(res, await authService.register({ name, email, password }));
});

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  ok(res, await authService.login({ email, password }));
});

exports.me = (req, res) => ok(res, { user: req.user });

exports.updateMe = asyncHandler(async (req, res) => {
  ok(res, { user: await authService.updateMe(req.user, { name: req.body.name, githubLogin: req.body.githubLogin }) });
});

exports.uploadAvatar = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError('Choose an image in the "avatar" field', 400, 'VALIDATION_ERROR');
  ok(res, { user: await authService.setAvatar(req.user, relativeName(req.file)) });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  ok(res, await authService.changePassword(req.user._id, { currentPassword, newPassword }));
});

// ---- Sign in with GitHub ----------------------------------------------------------------

// GET /api/auth/github/config: should the login page show the GitHub button?
exports.githubConfig = (req, res) => {
  const { enabled, mock } = githubAuth.config();
  ok(res, { enabled, mock });
};

// After GitHub, the browser lands back in the React app. Errors travel as a short code only.
const back = (res, path, params) => res.redirect(302, `${env.clientUrl}${path}${params ? `?${new URLSearchParams(params)}` : ''}`);

// GET /api/auth/github[?link=ticket]: 302 to GitHub's sign-in page
exports.githubStart = (req, res) => {
  const link = typeof req.query.link === 'string' ? req.query.link : '';
  try {
    const { url, cookie } = githubAuth.start({ linkTicket: link });
    res.setHeader('Set-Cookie', cookie);
    res.redirect(302, url);
  } catch (err) {
    back(res, link ? '/profile' : '/login', { github_error: err.code || 'GITHUB_OAUTH_FAILED' });
  }
};

// GET /api/auth/github/callback?code&state: finish, then send the browser back to the app
exports.githubCallback = async (req, res) => {
  const q = req.query;
  const state = typeof q.state === 'string' ? q.state : '';
  let linking = false;
  try {
    linking = Boolean(verifyOauthState(state).link);
  } catch {
    linking = false;
  }
  res.setHeader('Set-Cookie', githubAuth.clearCookie());
  if (q.error) return back(res, linking ? '/profile' : '/login', { github_error: q.error === 'access_denied' ? 'GITHUB_CANCELLED' : 'GITHUB_OAUTH_FAILED' });
  try {
    const result = await githubAuth.finish(req, { code: typeof q.code === 'string' ? q.code : '', state });
    const joined = (result.joined || []).length; // teams that had invited this GitHub username
    if (result.mode === 'link') return back(res, '/profile', { github: 'linked', ...(joined ? { joined } : {}) });
    // the token goes in the #fragment: browsers never send fragments to servers, so it stays
    // out of access logs and Referer headers; the app reads it and clears the address bar
    return res.redirect(302, `${env.clientUrl}/auth/github#token=${encodeURIComponent(result.token)}${joined ? `&joined=${joined}` : ''}`);
  } catch (err) {
    if (!(err instanceof AppError)) logger.error('github callback failed', { err: err.message });
    return back(res, linking ? '/profile' : '/login', { github_error: err.code || 'GITHUB_OAUTH_FAILED' });
  }
};

// POST /api/auth/github/link (logged in): a 2-minute ticket to start "Connect GitHub"
exports.githubLinkTicket = (req, res) => {
  if (!githubAuth.config().enabled) throw new AppError('Sign in with GitHub is not set up on this server', 404, 'NOT_FOUND');
  ok(res, { url: `/auth/github?link=${encodeURIComponent(signLinkTicket(req.user._id))}` });
};

// DELETE /api/auth/github/link (logged in)
exports.githubUnlink = asyncHandler(async (req, res) => ok(res, { user: await githubAuth.unlink(req.user._id) }));

// GET /api/auth/github/repos (logged in): my public repositories for the repo picker
exports.githubRepos = asyncHandler(async (req, res) => ok(res, await githubAuth.myRepos(req.user)));
