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

## 1b. GitHub demo (about 4 minutes)

Syncora connects a team to a GitHub repository. Every task gets a key like `SYN-12`. A merged pull request that says `closes SYN-12` marks the task done, but only after Syncora asks GitHub whether the PR is really merged and its checks passed. No public URL is needed: `npm run dev:memory` turns on a **mock GitHub API** inside the server, and `npm run demo:github` plays GitHub's part by sending webhooks signed exactly the way GitHub signs them.

Setup: the same two terminals as above, plus window **A** on the board **Syncora Core** and a second tab on the team **Dashboard** (scroll to **Live activity**, which shows a green **WebSocket** pill).

Third terminal:

```bash
cd server
npm run demo:github -- --step        # press Enter before each step; drop --step to run it straight through
```

| # | Script step | What the audience sees | Say |
|---|---|---|---|
| 1 | Connect `syncora-demo/app`, "Only GitHub can mark a task done" on | Team settings → GitHub shows the payload URL and a secret shown once. Task cards show keys like `SYN-3`. | "Connecting makes a random 48-character secret. GitHub signs every webhook with it, and we store it with `select:false` so the API never returns it again." |
| 2 | Ping | Terminal prints `pong` | "GitHub sends a ping when you add a webhook. The signature is already checked here." |
| 3 | PR #43 opened by chahat-demo mentions the Multer task | The task moves to In Progress by itself; toast "chahat-demo (GitHub) ..." | "Opening a PR that mentions a task starts it." |
| 4 | PR #41 by chiragdawra says `closes` the Task filters task, CI test fails | The card gets the PR count | "The PR links to the task as evidence." |
| 5 | Script tries to move that task to Done by hand | 409 `VERIFICATION_REQUIRED` with the reason | "With verification on, nobody can drag a task to Done. Only GitHub can." Try it yourself in window A: drag the card to Done and read the toast. |
| 6 | PR #41 merged while the test still fails | Card shows a red **Not verified** badge; open the task: "1 of 2 checks failed: test" | "Merging isn't enough. We call GitHub's REST API for the PR and its check runs, so a webhook can't lie to us." |
| 7 | Test fixed, `check_run` completes | Card moves to Done with a green **Verified** badge; activity says "via GitHub (PR #41)" | "The check_run webhook made us verify again. Now it passes." |
| 8 | Same delivery sent again | Terminal: `duplicate: true` | "Idempotency: GitHub retries deliveries. Each one has an `X-GitHub-Delivery` id, stored with a unique index, so a retry changes nothing." |
| 9 | Forged signature | 401 | "Wrong HMAC, rejected before we read the body." |
| 10 | PR #42 by bhumika-demo closes the Board page task; push to main by chahat-demo closes the stats task | Two more cards go to Done | "A direct push to the default branch works too, using the commit's check runs." |
| 11 | Contributors table | Terminal table, and the **Contributions on GitHub** panel on the dashboard | "Tasks done, verified, PRs merged, commits and average hours from start to merge, all from aggregation pipelines." |

Open any finished task: the **GitHub** section lists the PRs and commits with links (the mock opens a small PR page) and a **Verify on GitHub** button that runs the same check on demand.

Real GitHub instead of the mock: set `GITHUB_MOCK=false`, add a `GITHUB_TOKEN` (fine-grained, read-only on that repo), and give GitHub a public URL for the webhook, for example with `npx smee-client` or a deployed copy. Not needed for the evaluation.

Backup plan: TC-61 to TC-80 cover all of this in `npm test` and GitHub Actions.

## 1c. Sign in with GitHub (about 2 minutes, optional)

Branch `feat/github-login` only. With `npm run dev:memory` and no `GITHUB_CLIENT_ID`, the server shows a **pretend GitHub sign-in page**, so this works offline with no GitHub app.

| # | Do | The audience sees | Say |
|---|---|---|---|
| 1 | Log out, press **Continue with GitHub** | A GitHub-style page: "Authorize Syncora", four accounts | "This is the OAuth authorization code flow. The browser goes to GitHub with our client id, the scopes we want and a signed `state`." |
| 2 | Pick **@chiragdawra** | Back in Syncora as Chirag Dawra, toast "Signed in with GitHub as @chiragdawra" | "GitHub sent the browser back with a one-time code. The server swapped it for a token, server to server with the client secret, read the GitHub id and verified email, and found the existing account with that email." |
| 3 | Profile | **GitHub account: Linked to @chiragdawra**; the username box is locked | "Now the username is proven, not typed, so contribution stats can't be claimed by someone else." |
| 4 | Still as Chirag: team **Settings → Members**, type `@new-dev` in the add box, press Add | Toast "Invited @new-dev"; a "Waiting to sign in with GitHub" row | "@new-dev has no Syncora account yet, so the team stores a pending invite for that GitHub username." |
| 5 | Log out, Continue with GitHub, pick **@new-dev** | A brand new account, toast "You joined a team that invited @new-dev", the team is already in the list | "No account had that GitHub id or email, so one was made with no password. Right after sign-in the server looked up invites for this GitHub username and added them to the team. The invite only matches a username GitHub proved, never one someone typed." |
| 6 | As the owner, open a team with no repository → Dashboard | "Which repository is this team working on?" with a list of the owner's repos | "The dashboard asks for the repo so GitHub can keep the board honest." |

Email and password login still works for every account.

Real GitHub sign-in (not needed for the evaluation):
1. On GitHub: **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Homepage URL `http://localhost:5173`. Authorization callback URL `http://localhost:5173/api/auth/github/callback` (deployed: `https://<your-site>/api/auth/github/callback`).
3. Copy the **Client ID**, press **Generate a new client secret**, and put both in `server/.env` as `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. Restart the server. A real client id always wins over the mock.
4. Your real GitHub email isn't `owner@syncora.dev`, so link once: log in as `owner@syncora.dev`, open **Profile → Connect GitHub** and authorize. From then on **Continue with GitHub** opens the owner account. If you already signed in with GitHub before linking, that separate GitHub-only account is merged into the owner account at this step.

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
6. The same events also go out over a **WebSocket** at `/api/realtime/ws?ticket=…` (the dashboard's Live activity panel). If the socket can't open, that panel falls back to the SSE stream.

GitHub flow:

```
GitHub ──POST /api/github/webhook/:teamId──► raw body kept ─► HMAC-SHA256 check ─► delivery id stored (unique)
                                                                    │
     task key found in PR title/body/branch or commit message ◄─────┘
                                │ closes SYN-12 and merged?
                                ▼
          GET /repos/:repo/pulls/:n  +  GET /repos/:repo/commits/:sha/check-runs   (real GitHub or the mock)
                                │ all checks passed?
                                ▼
             task.move(done) ─► activity.log ─► bus ─► SSE + WebSocket ─► every open board
```

## 3. Viva questions with short answers

**Why both Server-Sent Events and WebSockets?** The board uses SSE: updates only flow server → browser, it's plain HTTP, reconnects by itself and works on Vercel. The dashboard's live feed uses a WebSocket to show the other way: one TCP connection upgraded with `101 Switching Protocols`, frames in both directions (the browser sends `ping`, the server answers `pong`). Both read the same event bus and the same team filter. Vercel can't hold WebSockets, so the panel falls back to SSE there.

**How did you build WebSockets without a library?** `src/realtime/ws.js` handles the http server's `upgrade` event: checks the ticket, answers with `Sec-WebSocket-Accept` = base64(SHA-1(key + the fixed GUID from RFC 6455)), then reads and writes frames by hand. Browser frames must be masked (we close with 1002 if not), frames over 64 KB close with 1009, and a ping every 25 s finds dead connections (TC-76 to TC-80).

**How does Sign in with GitHub work, and why is it safe?** OAuth 2.0 authorization code flow. `GET /api/auth/github` makes a random nonce, puts it in an HttpOnly cookie and in a signed 10-minute `state` JWT, and redirects to GitHub. GitHub sends the browser back to `/api/auth/github/callback?code&state`. We check that the state's signature is ours and that its nonce matches the cookie, so an attacker can't log you into their account (login CSRF). Then the server, not the browser, swaps the code for a token using the client secret, reads `/user` and `/user/emails`, and throws the token away. Accounts are matched by GitHub's numeric id (it never changes, even if the username does), then by verified email, else a new account is made. Our own JWT goes back in the URL `#fragment`, which browsers never send to servers, so it stays out of logs (TC-81 to TC-86).

**What is a webhook?** GitHub calling our API when something happens in the repository (a PR opened or merged, a push, a check finishing), instead of us polling GitHub. Our endpoint is `POST /api/github/webhook/:teamId` and needs no login, because the signature is the authentication.

**How do you know a webhook really came from GitHub?** HMAC. GitHub sends `X-Hub-Signature-256: sha256=` + HMAC-SHA256(secret, raw body). We keep the exact raw bytes (`express.json`'s `verify` hook), compute the same HMAC with the team's secret and compare with `crypto.timingSafeEqual`, so the time taken doesn't leak how many characters matched. A wrong or missing signature gets 401 (TC-64).

**Why the raw body and not `req.body`?** Re-serialising parsed JSON can change spacing or key order, so the HMAC would differ. The signature is over the bytes GitHub sent.

**What is idempotency here?** GitHub may deliver the same event more than once. Each delivery has an `X-GitHub-Delivery` id; we insert it into `githubdeliveries` with the id as `_id`, so a second insert fails with a duplicate-key error and we answer `duplicate: true` without doing anything (TC-67). If processing throws, we delete the record so GitHub's retry can try again. A TTL index removes ids after 7 days.

**Why ask GitHub again instead of trusting the webhook?** The webhook only says something happened. Verification reads the PR (`merged: true`) and its check runs from GitHub's REST API, so a stale, reordered or replayed event can't mark work done. If any check failed or is still running, the task stays where it is and shows the reason.

**How do task keys stay unique?** The team document has a counter; `findOneAndUpdate` with `$inc` gives each new task the next number atomically, and a unique partial index on `{team, key}` backs it up (TC-63).

**How do you match GitHub users to members?** Each person can add their GitHub username in Profile. Contribution stats group PRs and commits by GitHub login and join them to members; a login with no member still shows as its own row.

**Why a mock GitHub?** The evaluation laptop has no public URL for GitHub to call. With `GITHUB_MOCK=true` the server mounts `/api/mock-github`, which answers the same two REST endpoints, and `demo:github` sends real, signed webhooks to the real endpoint. Only the GitHub side is pretend; our code path is the production one. The mock is never mounted in production.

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
