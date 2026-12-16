/* Simulated teammate for a one-laptop live demo.
 * Logs in as another seeded user (Bhumika, admin@syncora.dev by default) and works on the board
 * through the normal REST API, a few seconds per step. Watch the board in the browser as
 * Chirag (owner@syncora.dev): the card appears and moves live, "Viewing now" shows Bhumika,
 * and the bell gets an "assigned you" and a "mentioned you" notification.
 *
 *   npm run demo:teammate                      (API on http://localhost:5000/api)
 *   npm run demo:teammate -- --api http://localhost:5050/api --delay 3 --cleanup
 *   options: --api URL  --as EMAIL  --board "Board name"  --delay SECONDS  --cleanup
 * Needs Node 20+ (built-in fetch). Works on Windows, macOS and Linux.
 */
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const API = (opt('api', process.env.SYNCORA_API || `http://localhost:${process.env.PORT || 5000}/api`)).replace(/\/$/, '');
const EMAIL = opt('as', 'admin@syncora.dev');
const PASSWORD = process.env.DEMO_PASSWORD || 'Password123';
const BOARD = opt('board', '');
const DELAY = Number(opt('delay', 4)) * 1000;
const CLEANUP = args.includes('--cleanup');

let token = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json.error ? json.error.message : ''}`);
  return json.data;
}

const step = async (label, fn) => {
  process.stdout.write(`- ${label} ... `);
  const out = await fn();
  console.log('done');
  await sleep(DELAY);
  return out;
};

async function main() {
  console.log(`Syncora demo teammate: ${EMAIL} on ${API}`);
  const login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  token = login.token;
  const me = login.user;

  const teams = await call('GET', '/teams');
  const teamSummary = teams.find((t) => t.name === 'Syncora Core') || teams[0];
  if (!teamSummary) throw new Error('This user has no team. Run npm run seed first.');
  const { team } = await call('GET', `/teams/${teamSummary._id}`);
  const owner = team.members.find((m) => m.role === 'owner').user;
  const boards = await call('GET', `/teams/${team._id}/boards?archived=false`);
  const board = boards.find((b) => !BOARD || b.name.toLowerCase() === BOARD.toLowerCase());
  if (!board) throw new Error(`No board named "${BOARD}" in ${team.name}`);
  console.log(`Acting as ${me.name} in "${team.name}" / "${board.name}". Owner: ${owner.name}\n`);

  // stay visible in "Viewing now" while the script runs
  await call('POST', `/boards/${board._id}/presence`);
  const beat = setInterval(() => call('POST', `/boards/${board._id}/presence`).catch(() => {}), 20000);

  const due = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const { task } = await step(`create a task assigned to ${owner.name}`, () =>
    call('POST', `/boards/${board._id}/tasks`, {
      title: 'Live demo: check the realtime board',
      description: 'Created by the demo teammate script to show live updates.',
      priority: 'high',
      assignee: owner._id,
      dueDate: due,
      labels: ['demo'],
    })
  );
  await step(`comment with @${owner.name}`, () =>
    call('POST', `/tasks/${task._id}/comments`, { text: `@${owner.name} can you look at this before the viva?` })
  );
  await step('move it to In Progress', () => call('PATCH', `/tasks/${task._id}/move`, { status: 'in_progress', position: 0 }));
  await step('raise priority to urgent', () => call('PATCH', `/tasks/${task._id}`, { priority: 'urgent' }));
  await step('move it to Done', () => call('PATCH', `/tasks/${task._id}/move`, { status: 'done', position: 0 }));
  if (CLEANUP) await step('delete the demo task', () => call('DELETE', `/tasks/${task._id}`));

  clearInterval(beat);
  await call('DELETE', `/boards/${board._id}/presence`).catch(() => {});
  console.log('\nFinished. Run it again for another round.');
}

main().catch((err) => {
  console.error(`\nDemo teammate stopped: ${err.message}`);
  if (/fetch failed|ECONNREFUSED/.test(err.message)) console.error(`Is the API running at ${API}? Start it with npm run dev:memory.`);
  process.exit(1);
});
