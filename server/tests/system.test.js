const { api, auth, createUserAndToken } = require('./helpers');
const spec = require('../src/docs/openapi');
const { findMentions } = require('../src/utils/mentions');
const { User } = require('../src/models');

// every route file and where routes/index.js mounts it
const MOUNTS = {
  '/health': 'health', '/status': 'status', '/docs': 'docs', '/realtime': 'realtime', '/auth': 'auth',
  '/teams': 'team', '/boards': 'board', '/tasks': 'task', '/comments': 'comment', '/admin': 'admin',
  '/notifications': 'notification', '/demo': 'demo', '/github': 'github',
};

function expressRoutes() {
  const out = [];
  for (const [prefix, file] of Object.entries(MOUNTS)) {
    if (prefix === '/docs') continue; // the docs pages document the API, they are not part of it
    const router = require(`../src/routes/${file}.routes`);
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const path = (prefix + (layer.route.path === '/' ? '' : layer.route.path)).replace(/:(\w+)/g, '{$1}');
      for (const method of Object.keys(layer.route.methods)) out.push(`${method} ${path}`);
    }
  }
  return out;
}

describe('Status page, API docs, demo mode', () => {
  test('TC-56 /api/status reports the database, realtime and request numbers without a login', async () => {
    await api().get('/api/health');
    const res = await api().get('/api/status');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'operational',
      environment: 'test',
      db: { state: 'connected', pingMs: expect.any(Number) },
      realtime: { mode: 'in-process', connections: expect.any(Number) },
      requests: { total: expect.any(Number), latencyMs: expect.any(Object) },
    });
    expect(res.body.data.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  test('TC-57 every Express route is in the OpenAPI document', () => {
    const documented = new Set();
    for (const [path, ops] of Object.entries(spec.paths)) for (const m of Object.keys(ops)) documented.add(`${m} ${path}`);
    const missing = expressRoutes().filter((r) => !documented.has(r));
    expect(missing).toEqual([]);
  });

  test('TC-58 /api/docs serves Swagger UI with its own CSP; the JSON is valid OpenAPI 3', async () => {
    const page = await api().get('/api/docs');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/html/);
    expect(page.headers['content-security-policy']).toMatch(/cdn\.jsdelivr\.net/);
    const json = await api().get('/api/docs/openapi.json');
    expect(json.body.openapi).toMatch(/^3\./);
    expect(Object.keys(json.body.paths).length).toBeGreaterThan(30);
  });

  test('TC-59 demo mode is off by default: no accounts shown, reset refused', async () => {
    const cfg = await api().get('/api/demo');
    expect(cfg.status).toBe(200);
    expect(cfg.body.data).toEqual({ enabled: false });

    const admin = await createUserAndToken('platform@t.dev', 'Platform Admin');
    await User.updateOne({ email: 'platform@t.dev' }, { role: 'admin' });
    expect((await api().post('/api/demo/reset').set(auth(admin.token))).status).toBe(404);
    const plain = await createUserAndToken('plain@t.dev', 'Plain User');
    expect((await api().post('/api/demo/reset').set(auth(plain.token))).status).toBe(403);
  });
});

describe('Mentions (unit)', () => {
  const people = [
    { _id: '1', name: 'Chahat Sharma' },
    { _id: '2', name: 'Chirag Dawra' },
    { _id: '3', name: 'Aman Verma' },
    { _id: '4', name: 'Aman Gupta' },
  ];
  test('TC-60 full names and unique first names match; emails and shared first names do not', () => {
    expect(findMentions('@Chahat Sharma and @chirag please look', people).sort()).toEqual(['1', '2']);
    expect(findMentions('mail x@Chahat.com', people)).toEqual([]);
    expect(findMentions('@Aman can you?', people)).toEqual([]); // two Amans: ambiguous
    expect(findMentions('@Aman Gupta can you?', people)).toEqual(['4']);
  });
});
