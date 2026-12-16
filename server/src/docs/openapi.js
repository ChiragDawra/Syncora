// OpenAPI 3.0 description of the Syncora API, served at /api/docs/openapi.json and shown with
// Swagger UI at /api/docs. tests/docs.test.js fails if a route exists in Express but not here.
const { version } = require('../../package.json');
const { STATUSES, PRIORITIES } = require('../models/Task');
const { SORTS } = require('../utils/buildTaskQuery');

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const idParam = (name) => ({ name, in: 'path', required: true, schema: { type: 'string', pattern: '^[a-f0-9]{24}$' } });
const q = (name, schema, description) => ({ name, in: 'query', required: false, schema, description });
const page = [q('page', { type: 'integer', minimum: 1 }), q('limit', { type: 'integer', minimum: 1, maximum: 100 })];
const json = (schema) => ({ required: true, content: { 'application/json': { schema } } });
const obj = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const str = (extra = {}) => ({ type: 'string', ...extra });

const ok = (description, data) => ({
  200: { description, content: { 'application/json': { schema: obj({ success: { type: 'boolean', example: true }, data: data || { type: 'object' } }) } } },
});
const created = (description, data) => ({
  201: { description, content: { 'application/json': { schema: obj({ success: { type: 'boolean', example: true }, data: data || { type: 'object' } }) } } },
});
const errors = (...codes) =>
  Object.fromEntries(codes.map((c) => [c, { $ref: `#/components/responses/E${c}` }]));

// op(tag, summary, { params, body, responses, public })
const op = (tag, summary, o = {}) => ({
  tags: [tag],
  summary,
  ...(o.description ? { description: o.description } : {}),
  ...(o.public ? { security: [] } : {}),
  ...(o.params ? { parameters: o.params } : {}),
  ...(o.body ? { requestBody: o.body } : {}),
  responses: { ...(o.responses || ok('OK')), ...errors(...(o.errors || (o.public ? [] : [401]))) },
});

const taskBody = obj({
  title: str({ minLength: 3, maxLength: 120 }),
  description: str({ maxLength: 2000 }),
  status: str({ enum: STATUSES }),
  priority: str({ enum: PRIORITIES }),
  assignee: { type: 'string', nullable: true, description: 'User id of a team member, or null' },
  dueDate: { type: 'string', format: 'date', nullable: true },
  labels: { type: 'array', maxItems: 10, items: str({ maxLength: 20 }) },
});

const spec = {
  openapi: '3.0.3',
  info: {
    title: 'Syncora API',
    version,
    description:
      'Team task board API (Express + MongoDB). Log in with POST /auth/login, copy data.token, press Authorize and paste it. ' +
      'Every response uses the envelope { success, data, meta? } or { success: false, error: { code, message, details }, requestId }.',
  },
  servers: [{ url: '/api' }],
  security: [{ bearerAuth: [] }],
  tags: [
    { name: 'System' }, { name: 'Auth' }, { name: 'Teams' }, { name: 'Boards' }, { name: 'Tasks' },
    { name: 'Comments' }, { name: 'Notifications' }, { name: 'Realtime' }, { name: 'GitHub' }, { name: 'Demo' }, { name: 'Admin' },
  ],
  paths: {
    '/health': { get: op('System', 'Liveness: 200 when the database is connected, 503 otherwise', { public: true }) },
    '/status': { get: op('System', 'Status page data: version, uptime, database, cache, live connections, traffic', { public: true }) },

    '/auth/register': { post: op('Auth', 'Create an account', { public: true, body: json(obj({ name: str(), email: str({ format: 'email' }), password: str({ minLength: 8 }) }, ['name', 'email', 'password'])), responses: created('Account and token', obj({ user: ref('User'), token: str() })), errors: [400, 409, 429] }) },
    '/auth/login': { post: op('Auth', 'Log in and get a JWT', { public: true, body: json(obj({ email: str(), password: str() }, ['email', 'password'])), responses: ok('User and token', obj({ user: ref('User'), token: str() })), errors: [400, 401, 429] }) },
    '/auth/me': {
      get: op('Auth', 'The logged-in user', { responses: ok('User', obj({ user: ref('User') })) }),
      patch: op('Auth', 'Change my name and/or GitHub username (send at least one; "" unlinks GitHub)', { body: json(obj({ name: str(), githubLogin: str({ example: 'chiragdawra' }) })), errors: [400, 401] }),
    },
    '/auth/me/avatar': { post: op('Auth', 'Upload an avatar (multipart field "avatar", image up to the size limit)', { body: { required: true, content: { 'multipart/form-data': { schema: obj({ avatar: str({ format: 'binary' }) }) } } }, errors: [400, 401, 413] }) },
    '/auth/github/config': { get: op('Auth', 'Is "Continue with GitHub" available? (mock = the laptop demo sign-in page)', { public: true, responses: ok('Config', obj({ enabled: { type: 'boolean' }, mock: { type: 'boolean' } })) }) },
    '/auth/github': { get: op('Auth', 'Start Sign in with GitHub: sets a short-lived HttpOnly state cookie and 302s to GitHub. Optional ?link=<ticket> from POST /auth/github/link connects GitHub to the logged-in account instead', { public: true, params: [{ name: 'link', in: 'query', required: false, schema: str() }], responses: { 302: { description: 'Redirect to GitHub (or back to the app with ?github_error=CODE)' } }, errors: [429] }) },
    '/auth/github/callback': { get: op('Auth', 'GitHub sends the browser here with ?code&state. Checks state against the cookie, swaps the code for a token, then redirects to /auth/github#token=... (login) or /profile?github=linked', { public: true, params: [{ name: 'code', in: 'query', schema: str() }, { name: 'state', in: 'query', schema: str() }], responses: { 302: { description: 'Back to the app' } }, errors: [429] }) },
    '/auth/github/link': {
      post: op('Auth', 'Get a 2-minute ticket URL for "Connect GitHub" (a full-page redirect cannot carry the JWT header)', { responses: ok('Start URL', obj({ url: str({ example: '/auth/github?link=...' }) })), errors: [401, 404] }),
      delete: op('Auth', 'Unlink GitHub from my account (needs a password, or the account could not log in again)', { responses: ok('User', obj({ user: ref('User') })), errors: [400, 401] }),
    },
    '/auth/github/repos': { get: op('Auth', 'Public repositories of my linked GitHub account, newest push first (repo picker)', { errors: [401, 502] }) },
    '/auth/me/password': { patch: op('Auth', 'Change my password', { body: json(obj({ currentPassword: str(), newPassword: str() }, ['currentPassword', 'newPassword'])), errors: [400, 401] }) },

    '/teams': {
      get: op('Teams', 'Teams I belong to, with my role'),
      post: op('Teams', 'Create a team (I become its owner)', { body: json(obj({ name: str(), description: str() }, ['name'])), responses: created('Team'), errors: [400, 401] }),
    },
    '/teams/{teamId}': {
      get: op('Teams', 'Team details and members', { params: [idParam('teamId')], errors: [401, 403, 404] }),
      patch: op('Teams', 'Rename or describe the team (owner, admin)', { params: [idParam('teamId')], body: json(obj({ name: str(), description: str() })), errors: [400, 401, 403, 404] }),
      delete: op('Teams', 'Delete the team and everything in it (owner)', { params: [idParam('teamId')], errors: [401, 403, 404] }),
    },
    '/teams/{teamId}/members': { post: op('Teams', 'Add a user by email, or by GitHub username (added now, or a pending invite claimed at GitHub sign-in) (owner, admin)', { params: [idParam('teamId')], body: json(obj({ email: str(), githubLogin: str(), role: str({ enum: ['member', 'admin'] }) })), errors: [400, 401, 403, 404, 409] }) },
    '/teams/{teamId}/invites/{login}': { delete: op('Teams', 'Cancel a pending GitHub invite (owner, admin)', { params: [idParam('teamId'), { name: 'login', in: 'path', required: true, schema: { type: 'string' } }], errors: [400, 401, 403, 404] }) },
    '/teams/{teamId}/members/{userId}': {
      patch: op('Teams', "Change a member's role (owner)", { params: [idParam('teamId'), idParam('userId')], body: json(obj({ role: str({ enum: ['member', 'admin'] }) }, ['role'])), errors: [400, 401, 403, 404] }),
      delete: op('Teams', 'Remove a member, or leave when it is me', { params: [idParam('teamId'), idParam('userId')], errors: [400, 401, 403, 404] }),
    },
    '/teams/{teamId}/dashboard': { get: op('Teams', 'Dashboard numbers (aggregation, cached in Redis when on)', { params: [idParam('teamId')], errors: [401, 403, 404] }) },
    '/teams/{teamId}/activity': { get: op('Teams', 'Activity log, newest first', { params: [idParam('teamId'), ...page], errors: [401, 403, 404] }) },
    '/teams/{teamId}/github': {
      get: op('GitHub', 'Connected repository, webhook URL and task key (the secret is never shown again)', { params: [idParam('teamId')], responses: ok('GitHub settings', obj({ github: ref('GithubSettings') })), errors: [401, 403, 404] }),
      put: op('GitHub', 'Connect or update the repository (owner, admin). A new connection or rotateSecret returns the webhook secret once', {
        params: [idParam('teamId')],
        body: json(obj({ repo: str({ example: 'chiragdawra/syncora' }), requireVerification: { type: 'boolean', description: 'Done only after GitHub verifies the task' }, rotateSecret: { type: 'boolean' } }, ['repo'])),
        responses: ok('Settings, the secret when new, and how many older tasks got keys', obj({ github: ref('GithubSettings'), secret: str(), keyedTasks: { type: 'integer' } })),
        errors: [400, 401, 403, 404],
      }),
      delete: op('GitHub', 'Disconnect the repository (owner, admin)', { params: [idParam('teamId')], errors: [401, 403, 404] }),
    },
    '/teams/{teamId}/github/contributors': {
      get: op('GitHub', 'Per member: tasks done, tasks GitHub verified, PRs merged, commits linked, average hours from start to merge', {
        params: [idParam('teamId')],
        responses: ok('Rows, best first; meta.repo', { type: 'array', items: ref('Contributor') }),
        errors: [401, 403, 404],
      }),
    },
    '/github/webhook/{teamId}': {
      post: op('GitHub', 'GitHub webhook receiver (pull_request, push, check_run, check_suite, ping)', {
        public: true,
        description:
          'Authenticated by HMAC: X-Hub-Signature-256 = "sha256=" + hex(HMAC-SHA256(secret, raw body)). Idempotent: a repeated X-GitHub-Delivery id ' +
          'returns { duplicate: true } and changes nothing. A merged PR or a push to the default branch that says "closes SYN-12" verifies SYN-12 through the ' +
          'GitHub API (merged + all checks passed) and moves it to Done.',
        params: [
          idParam('teamId'),
          { name: 'X-GitHub-Event', in: 'header', required: true, schema: str({ example: 'pull_request' }) },
          { name: 'X-GitHub-Delivery', in: 'header', required: true, schema: str({ format: 'uuid' }) },
          { name: 'X-Hub-Signature-256', in: 'header', required: true, schema: str({ example: 'sha256=4f2a...' }) },
        ],
        body: json({ type: 'object', description: 'The GitHub event payload, sent as application/json' }),
        responses: ok('What the delivery changed', obj({ event: str(), deliveryId: str(), linked: { type: 'array', items: str() }, started: { type: 'array', items: str() }, verified: { type: 'array', items: str() }, failed: { type: 'array', items: str() }, pending: { type: 'array', items: str() }, duplicate: { type: 'boolean' } })),
        errors: [400, 401, 404, 415],
      }),
    },
    '/teams/{teamId}/boards': {
      get: op('Boards', "The team's boards", { params: [idParam('teamId'), q('archived', str({ enum: ['true', 'false', 'all'] }))], errors: [401, 403, 404] }),
      post: op('Boards', 'Create a board (owner, admin)', { params: [idParam('teamId')], body: json(obj({ name: str(), description: str(), color: str({ example: '#6366f1' }) }, ['name'])), responses: created('Board'), errors: [400, 401, 403, 404] }),
    },

    '/boards/{boardId}': {
      get: op('Boards', 'Board details', { params: [idParam('boardId')], errors: [401, 403, 404] }),
      patch: op('Boards', 'Edit or archive a board (owner, admin)', { params: [idParam('boardId')], body: json(obj({ name: str(), description: str(), color: str(), archived: { type: 'boolean' } })), errors: [400, 401, 403, 404] }),
      delete: op('Boards', 'Delete a board, its tasks, comments and files (owner, admin)', { params: [idParam('boardId')], errors: [401, 403, 404] }),
    },
    '/boards/{boardId}/stats': { get: op('Boards', 'Counts by status and priority ($facet aggregation)', { params: [idParam('boardId')], errors: [401, 403, 404] }) },
    '/boards/{boardId}/presence': {
      get: op('Boards', 'Who is viewing this board right now', { params: [idParam('boardId')], responses: ok('Viewers', obj({ viewers: { type: 'array', items: ref('Viewer') } })), errors: [401, 403, 404] }),
      post: op('Boards', 'Heartbeat: I am viewing this board (send every 20 s)', { params: [idParam('boardId')], responses: ok('Viewers', obj({ viewers: { type: 'array', items: ref('Viewer') } })), errors: [401, 403, 404] }),
      delete: op('Boards', 'I left this board', { params: [idParam('boardId')], errors: [401, 403, 404] }),
    },
    '/boards/{boardId}/tasks': {
      get: op('Tasks', 'Tasks on a board with filters, search, sort and pages', {
        params: [
          idParam('boardId'), ...page,
          q('status', str(), `Comma list of ${STATUSES.join(', ')}`),
          q('priority', str(), `Comma list of ${PRIORITIES.join(', ')}`),
          q('assignee', str(), 'me, none or a user id'),
          q('label', str()), q('q', str(), 'Text search in title and description'),
          q('overdue', str({ enum: ['true', 'false'] })),
          q('dueBefore', str({ format: 'date' })), q('dueAfter', str({ format: 'date' })),
          q('sort', str({ enum: Object.keys(SORTS) })),
        ],
        responses: ok('Tasks', { type: 'array', items: ref('Task') }),
        errors: [400, 401, 403, 404],
      }),
      post: op('Tasks', 'Create a task (assignee gets a notification)', { params: [idParam('boardId')], body: json({ ...taskBody, required: ['title'] }), responses: created('Task', obj({ task: ref('Task') })), errors: [400, 401, 403, 404] }),
    },

    '/tasks/mine': { get: op('Tasks', 'Tasks assigned to me across my teams', { params: [...page, q('status', str()), q('priority', str()), q('overdue', str()), q('sort', str())] }) },
    '/tasks/{taskId}': {
      get: op('Tasks', 'Task details', { params: [idParam('taskId')], responses: ok('Task', obj({ task: ref('Task') })), errors: [401, 403, 404] }),
      patch: op('Tasks', 'Edit a task (a new assignee gets a notification)', { params: [idParam('taskId')], body: json(taskBody), errors: [400, 401, 403, 404] }),
      delete: op('Tasks', 'Delete a task (creator, admin, owner)', { params: [idParam('taskId')], errors: [401, 403, 404] }),
    },
    '/tasks/{taskId}/move': { patch: op('Tasks', 'Move to a column and position (drag and drop). 409 VERIFICATION_REQUIRED when the team requires GitHub verification for Done', { params: [idParam('taskId')], body: json(obj({ status: str({ enum: STATUSES }), position: { type: 'integer', minimum: 0 } }, ['status'])), errors: [400, 401, 403, 404, 409] }) },
    '/tasks/{taskId}/github/verify': {
      post: op('GitHub', 'Ask GitHub now: a merged PR (or default-branch commit) with all checks passing moves the task to Done; otherwise the reason is saved', {
        params: [idParam('taskId')],
        responses: ok('Verdict and the task', obj({ verification: ref('Verification'), status: str({ enum: STATUSES }), task: ref('Task') })),
        errors: [400, 401, 403, 404],
      }),
    },
    '/tasks/{taskId}/attachments': { post: op('Tasks', 'Upload files (multipart field "files", up to 5)', { params: [idParam('taskId')], body: { required: true, content: { 'multipart/form-data': { schema: obj({ files: { type: 'array', items: str({ format: 'binary' }) } }) } } }, errors: [400, 401, 403, 404, 413] }) },
    '/tasks/{taskId}/attachments/{attachmentId}': { delete: op('Tasks', 'Remove an attachment', { params: [idParam('taskId'), idParam('attachmentId')], errors: [401, 403, 404] }) },
    '/tasks/{taskId}/comments': {
      get: op('Comments', "A task's comments, newest first", { params: [idParam('taskId'), ...page], errors: [401, 403, 404] }),
      post: op('Comments', 'Comment; "@Full Name" notifies that team member', { params: [idParam('taskId')], body: json(obj({ text: str({ maxLength: 1000 }) }, ['text'])), responses: created('Comment'), errors: [400, 401, 403, 404] }),
    },
    '/comments/{commentId}': {
      patch: op('Comments', 'Edit my comment', { params: [idParam('commentId')], body: json(obj({ text: str() }, ['text'])), errors: [400, 401, 403, 404] }),
      delete: op('Comments', 'Delete a comment (author, admin, owner)', { params: [idParam('commentId')], errors: [401, 403, 404] }),
    },

    '/notifications': { get: op('Notifications', 'My notifications, newest first; meta.unreadCount', { params: [...page, q('unread', str({ enum: ['true', 'false'] }))], responses: ok('Notifications', { type: 'array', items: ref('Notification') }), errors: [400, 401] }) },
    '/notifications/read-all': { post: op('Notifications', 'Mark all my notifications read') },
    '/notifications/{notificationId}/read': { patch: op('Notifications', 'Mark one notification read (only my own; others are 404)', { params: [idParam('notificationId')], errors: [400, 401, 404] }) },

    '/realtime/ticket': { post: op('Realtime', 'Get a 60-second ticket for the live stream', { responses: ok('Ticket', obj({ ticket: str(), expiresIn: { type: 'integer', example: 60 } })) }) },
    '/realtime/stream': {
      get: op('Realtime', 'Server-Sent Events: live changes for my teams and my notifications', {
        public: true,
        description: 'Open with new EventSource("/api/realtime/stream?ticket=..."). Each message is `data: {type, team, board, task, actor, meta, at}`. Swagger UI cannot show a stream; try it with curl -N.',
        params: [{ name: 'ticket', in: 'query', required: true, schema: str() }],
        responses: { 200: { description: 'text/event-stream that stays open', content: { 'text/event-stream': { schema: str() } } } },
        errors: [401],
      }),
    },

    '/realtime/ws': {
      get: op('Realtime', 'WebSocket live feed (HTTP upgrade): same events as the stream, both directions', {
        public: true,
        description: 'new WebSocket("ws://host/api/realtime/ws?ticket=..."). 101 Switching Protocols, then JSON text frames {type, team, actor, meta, at}. Send {"type":"ping"} to get {"type":"pong"}. Not on Vercel (no WebSockets there): the client falls back to the SSE stream.',
        params: [{ name: 'ticket', in: 'query', required: true, schema: str() }],
        responses: { 101: { description: 'Switching Protocols' } },
        errors: [400, 401],
      }),
    },
    '/demo': { get: op('Demo', 'Is demo mode on, and the demo accounts', { public: true }) },
    '/demo/reset': { post: op('Demo', 'Wipe and re-seed the demo database (platform admin, demo mode only)', { errors: [401, 403, 404] }) },

    '/admin/users': { get: op('Admin', 'All users (platform admin)', { params: [...page, q('q', str())], errors: [401, 403] }) },
    '/admin/stats': { get: op('Admin', 'Platform totals (platform admin)', { errors: [401, 403] }) },
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      User: obj({ _id: str(), name: str(), email: str(), avatarUrl: str(), role: str({ enum: ['user', 'admin'] }), githubLogin: str() }),
      Task: obj({
        _id: str(), board: str(), team: str(), title: str(), description: str(),
        status: str({ enum: STATUSES }), priority: str({ enum: PRIORITIES }),
        assignee: { ...ref('User'), nullable: true }, dueDate: { type: 'string', format: 'date-time', nullable: true },
        labels: { type: 'array', items: str() }, position: { type: 'integer' }, isOverdue: { type: 'boolean' },
        commentCount: { type: 'integer' }, attachmentCount: { type: 'integer' },
        key: str({ example: 'SYN-12' }), number: { type: 'integer' }, startedAt: { type: 'string', format: 'date-time', nullable: true },
        github: obj({ links: { type: 'array', items: ref('GithubLink') }, verification: ref('Verification') }),
      }),
      GithubLink: obj({
        type: str({ enum: ['pr', 'commit'] }), number: { type: 'integer' }, sha: str(), headSha: str(), url: str(), title: str(),
        author: str({ description: 'GitHub username' }), state: str(), merged: { type: 'boolean' }, mergedAt: { type: 'string', format: 'date-time', nullable: true },
        closes: { type: 'boolean', description: 'true for "closes KEY", false for a plain mention' }, branch: str(),
      }),
      Verification: obj({ state: str({ enum: ['pending', 'verified', 'failed'], nullable: true }), reason: str({ example: '1 of 3 checks failed: test' }), checkedAt: { type: 'string', format: 'date-time', nullable: true }, pr: { type: 'integer', nullable: true }, sha: str() }),
      GithubSettings: obj({ connected: { type: 'boolean' }, repo: str(), requireVerification: { type: 'boolean' }, connectedAt: { type: 'string', format: 'date-time', nullable: true }, key: str({ example: 'SYN' }), webhookUrl: str(), events: { type: 'array', items: str() } }),
      Contributor: obj({ user: { ...obj({ _id: str(), name: str(), avatarUrl: str() }), nullable: true }, githubLogin: str(), tasksDone: { type: 'integer' }, tasksVerified: { type: 'integer' }, prsMerged: { type: 'integer' }, commits: { type: 'integer' }, avgHoursToMerge: { type: 'number', nullable: true } }),
      Notification: obj({
        _id: str(), type: str({ enum: ['task.assigned', 'comment.added', 'comment.mention', 'task.completed'] }),
        actor: ref('User'), team: str(), board: obj({ _id: str(), name: str() }), task: str(),
        title: str(), excerpt: str(), read: { type: 'boolean' }, createdAt: str({ format: 'date-time' }),
      }),
      Viewer: obj({ _id: str(), name: str(), avatarUrl: str(), lastSeen: str({ format: 'date-time' }) }),
      Error: obj({
        success: { type: 'boolean', example: false },
        error: obj({ code: str({ example: 'FORBIDDEN' }), message: str(), details: { type: 'array', items: obj({ field: str(), message: str() }) } }),
        requestId: str(),
      }),
    },
    responses: Object.fromEntries(
      [
        [400, 'Validation error (details lists the fields)'],
        [401, 'Not logged in, or the token is invalid or expired'],
        [403, 'Logged in, but your role or team does not allow this'],
        [404, 'Not found'],
        [409, 'Conflict (already exists, or GitHub has not verified the task yet)'],
        [413, 'File too large'],
        [415, 'Webhook body must be application/json'],
        [429, 'Too many requests'],
        [502, 'GitHub could not be reached or answered with an error'],
      ].map(([code, description]) => [`E${code}`, { description, content: { 'application/json': { schema: ref('Error') } } }])
    ),
  },
};

module.exports = spec;
