// Read and check environment variables once at startup, export a frozen object.
// Every other file reads config from here, never from process.env directly.
require('dotenv').config({ quiet: true });

const required = ['MONGODB_URI', 'JWT_SECRET'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  // logger depends on env, so plain console here is intentional
  console.error(`Missing env vars: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must be at least 32 characters');
  process.exit(1);
}

module.exports = Object.freeze({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, ''),
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB) || 5,
  logLevel: process.env.LOG_LEVEL || 'info',
  redisUrl: process.env.REDIS_URL || '',
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX) || 10,
  // Live updates: end each SSE stream after this many seconds (0 = never). Vercel cuts
  // functions at 300 s, so it defaults to 280 there; the browser reconnects on its own.
  streamMaxSeconds: Number(process.env.STREAM_MAX_SECONDS) || (process.env.VERCEL ? 280 : 0),
  // Demo mode: one-click demo logins on the login page and a "reset demo data" button.
  // Reset wipes the database, so never turn this on for real data.
  demoMode: process.env.DEMO_MODE === 'true',
  // GitHub integration (unit 8: webhooks). GITHUB_MOCK serves a fake GitHub API from this
  // server at /api/mock-github, so the whole flow runs on a laptop with no public URL.
  // It is never on in production.
  githubMock: process.env.GITHUB_MOCK === 'true' && process.env.NODE_ENV !== 'production',
  githubApiUrl: (
    process.env.GITHUB_API_URL ||
    (process.env.GITHUB_MOCK === 'true' && process.env.NODE_ENV !== 'production'
      ? `http://127.0.0.1:${Number(process.env.PORT) || 5000}/api/mock-github`
      : 'https://api.github.com')
  ).replace(/\/$/, ''),
  githubToken: process.env.GITHUB_TOKEN || '', // optional: higher rate limit and private repos
  // Sign in with GitHub (OAuth App). In mock mode a pretend GitHub sign-in page is served by
  // this server, so the login works on a laptop without creating an OAuth App.
  githubClientId: process.env.GITHUB_CLIENT_ID || '',
  githubClientSecret: process.env.GITHUB_CLIENT_SECRET || '',
  githubOauthUrl: (process.env.GITHUB_OAUTH_URL || 'https://github.com').replace(/\/$/, ''),
  // must match the OAuth App's "Authorization callback URL" exactly
  githubCallbackUrl:
    process.env.GITHUB_CALLBACK_URL || `${(process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '')}/api/auth/github/callback`,
  gitSha: process.env.GIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT || '',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
});
