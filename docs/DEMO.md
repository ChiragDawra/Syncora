# Syncora: live demo script and viva notes

For the Back End Engineering-II evaluation. The demo takes about 6 minutes and shows Syncora working as a team product: two people on one board, changes appearing instantly, notifications, who is viewing, and the API's own health page.

## 0. Before you walk in (10 minutes)

```bash
cd server
npm install
npm run dev:memory -- --reseed      # local MongoDB + fresh demo data, DEMO_MODE on
# second terminal
cd client
npm install
npm run dev                          # http://localhost:5173
```

The client's dev proxy sends `/api` to port **5001** (see `client/vite.config.js`). If your API runs on 5000, start the client with `API_PROXY_TARGET=http://localhost:5000 npm run dev`, or set `PORT=5001` in `server/.env`.

Open two browser windows side by side:

- **Window A** (normal): log in with **Try the demo → Owner** (Chirag Dawra).
- **Window B** (incognito, so it has its own login): **Try the demo → Member** (Chahat).
- Both open the board **Syncora Core**.
- Third tab: http://localhost:5173/status

Backup plan if the laptop misbehaves: the 20 automated tests for these features (TC-41 to TC-60) run with `npm test` and in GitHub Actions; show the green run.

## 1. Demo (about 6 minutes)

| # | Do | Say |
|---|---|---|
| 1 | Point at the board header in both windows | "Both of us are on this board. The green dot is the live connection, and 'Viewing now' shows who has the board open. That's a heartbeat every 20 seconds stored in MongoDB with a TTL index." |
| 2 | In **A**, drag a card from To Do to In Progress | "Watch window B." Card moves in B within a second, with a toast "Chirag Dawra moved ... to In Progress". |
| 3 | In **A**, create a task assigned to **Chahat** | B's bell turns red with 1 and a toast says "Chirag Dawra assigned you ...". |
| 4 | In **B**, open the bell, click the notification | Opens the task drawer straight from the notification. Unread count drops. |
| 5 | In **B**, comment `@Chirag can you review?` | A gets a "mentioned you" notification. Explain @mention parsing in `utils/mentions.js`. |
| 6 | In **B**, move the task to Done | A gets "Chahat finished ..." because A created it. The dashboard page updates by itself. |
| 7 | Third terminal: `cd server && npm run demo:teammate` | A scripted teammate (Bhumika, admin) joins the board, creates a task, comments, changes priority and finishes it, every 4 seconds. Both windows follow along with no clicks. |
| 8 | Status tab | "Public status page: database ping, cache, how many live connections, request count, error rate, median and p95 latency. It polls `GET /api/status` every 5 seconds." |
| 9 | Click **API docs** (or open http://localhost:5001/api/docs) | "Every endpoint is documented in OpenAPI 3. A test fails if anyone adds a route without documenting it." Try `GET /health` with **Try it out**. |
| 10 | Log in as **Outsider** and paste the board URL | 403 page: live events are filtered by team membership on the server, same as REST. |

Reset between runs: Profile → **Reset demo data** (owner is a platform admin), or restart with `npm run dev:memory -- --reseed`.

## 2. How it works (one slide)

```
Browser (EventSource) ──GET /api/realtime/stream?ticket=…──► Express
   ▲                                                           │
   │ data: {"type":"task.moved","board":…,"task":…}            │ activity.log() / notify()
   │                                                           ▼
   └──────── stream.js (filters by team) ◄── bus.js (EventEmitter, Redis pub/sub across servers)
```

1. The client swaps its JWT for a 60-second **stream ticket** (`POST /api/realtime/ticket`), because `EventSource` cannot send an Authorization header and a long-lived JWT should never sit in a URL or a log.
2. It opens `GET /api/realtime/stream?ticket=…`: a normal HTTP response that never ends, `Content-Type: text/event-stream`. Each event is `id: …\ndata: {json}\n\n`. A `: ping` comment every 25 s keeps proxies from closing it.
3. Every service that already wrote an activity entry now also **publishes** an event on the bus. `stream.js` sends it only to connections whose user is in that team (or, for notifications, only to that user).
4. Events carry ids and a title, never full documents. The page re-reads the data through the normal REST routes, so every permission check stays in one place.
5. With `REDIS_URL` set, the bus also publishes to Redis, so a change on server 1 reaches a browser connected to server 2.

## 3. Viva questions with short answers

**Why Server-Sent Events and not WebSockets / Socket.IO?** Updates only flow server → browser; actions already go through REST. SSE is plain HTTP, works through the Vite proxy, compression and load balancers, reconnects automatically, and needs no new package. WebSockets would make sense for two-way traffic like collaborative typing.

**How is the stream authenticated?** Short-lived ticket JWT with `typ: 'stream'` and a 60 s expiry, sent as a query parameter. `protect` rejects any token that has a `typ`, so a ticket can't be used as a login token (TC-42), and morgan masks `ticket=` in logs.

**What if the connection drops?** `RealtimeContext` closes the EventSource, waits 1, 2, 4, 8 then 15 s, gets a fresh ticket and reconnects. After reconnecting it emits `resync` so every open page reloads what it may have missed. The Live pill shows Reconnecting meanwhile.

**How do you stop one team seeing another team's events?** On connect the server loads the user's team ids. `canDeliver` sends an event only if its team is in that set, or the event is addressed to that user. Joining or being removed from a team updates the set on the open connection (TC-46).

**How does it scale to several servers?** In-process EventEmitter for one server; with Redis, each server publishes to the `syncora:events` channel and subscribes with a duplicate connection. Each message carries the origin instance id so a server doesn't deliver its own event twice. `/api/status` shows `mode: redis` or `in-process`.

**How is "Viewing now" stored?** `presence` collection, one document per (board, user), unique compound index, upserted by each heartbeat. A TTL index removes rows 2 minutes after `lastSeen`; the API only counts heartbeats from the last 45 s. Deleting a board deletes its presence rows in the same transaction (TC-55).

**Who gets notified?** Assignee on create or reassign; @mentioned members on a comment; the task's creator and assignee for other comments; the creator when someone else moves the task to Done. Never the person who did it. Notifications expire after 60 days (TTL index).

**How do @mentions work?** `utils/mentions.js` matches `@Full Name`, or `@First` when only one team member has that first name. A lookbehind stops `x@Chahat.com` from matching (TC-60).

**What's on the status page and why is it public?** Version, commit, uptime, DB ping, cache state, live connection counts and request metrics (count, last minute, 5xx rate, p50/p95 latency over the last 500 requests). It holds no user data or secrets, like a public status page.

**How do you keep the API docs true?** The OpenAPI document is in `src/docs/openapi.js`; TC-57 walks every Express router and fails if a route is missing from it. Swagger UI is served at `/api/docs` with its own Content Security Policy that allows only the jsdelivr CDN.

**What does demo mode do and why is it safe?** `DEMO_MODE=true` shows one-click demo accounts on the login page and lets a platform admin reset the database to the seed data. It is off by default; with it off, `GET /api/demo` returns `enabled: false` and reset returns 404 (TC-59). Never turn it on with real users.

**What about Vercel?** Serverless functions can't hold a connection forever, so `STREAM_MAX_SECONDS` (280 s on Vercel by default) ends each stream and the client reconnects with a new ticket. On Render or Docker streams stay open.
