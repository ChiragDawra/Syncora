import api from './client';

export const register = (body) => api.post('/auth/register', body);
export const login = (body) => api.post('/auth/login', body);
export const getMe = () => api.get('/auth/me');
export const updateMe = (body) => api.patch('/auth/me', body);
export const changePassword = (body) => api.patch('/auth/me/password', body);
export const uploadAvatar = (file, onUploadProgress) => {
  const form = new FormData();
  form.append('avatar', file);
  return api.post('/auth/me/avatar', form, { onUploadProgress });
};

// Sign in with GitHub. Start and finish are full-page redirects, so these are plain URLs.
const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
export const githubStartUrl = (path = '/auth/github') => `${API_BASE}${path}`;
export const getGithubConfig = (cfg) => api.get('/auth/github/config', cfg);
export const getGithubLinkUrl = () => api.post('/auth/github/link');
export const unlinkGithub = () => api.delete('/auth/github/link');
export const getMyRepos = (cfg) => api.get('/auth/github/repos', cfg);

// what the server's ?github_error=CODE means, in words
export const GITHUB_ERRORS = {
  OAUTH_STATE_INVALID: 'The GitHub sign-in expired or was started in another tab. Try again.',
  GITHUB_CANCELLED: 'GitHub sign-in was cancelled.',
  GITHUB_OAUTH_FAILED: 'GitHub did not accept the sign-in. Try again.',
  GITHUB_ALREADY_LINKED: 'That GitHub account is already linked to another Syncora account.',
  INVALID_TOKEN: 'That link expired. Press Connect GitHub again.',
  FORBIDDEN: 'This account is turned off.',
  NOT_FOUND: 'Sign in with GitHub is not set up on this server.',
  GITHUB_UNREACHABLE: 'Could not reach GitHub. Check the connection and try again.',
};
export const githubErrorText = (code) => (code ? GITHUB_ERRORS[code] || 'GitHub sign-in did not work. Try again.' : '');
