# Krikbuzz Live

A full-stack, mobile-first **simulated** cricket match centre for the Full Stack Developer build challenge. It includes one always-running T5 exhibition match (`demo`) between India and Australia, independent alternating five-over innings, persisted events, real-time WebSockets, prediction scoring, fan chat and grounded AI. It is an original interface and does not use a real score feed.

## 1. Run on Windows (PowerShell)

Install Node.js 24 LTS or a later supported version. SQLite is built into Node, so you do not need to install a separate database.

```powershell
cd krikbuzz-live
npm ci
Copy-Item .env.example .env
npm run build
npm start
```

If `npm start` says it cannot find Express, run `npm ci` in the extracted folder first. Do not run the ZIP directly. If your Node version is below 24, upgrade it and reopen PowerShell.

Open **http://localhost:3000** in Chrome or Edge. You can browse without signing in; create a fan account to predict and post chat. The simulator creates a delivery every 2.5 seconds even if no one is connected, and it loops indefinitely. The first run seeds 12 demo deliveries. Each delivery receives a globally increasing sequence number, including wides and no-balls. All persistent data are saved in `data/krikbuzz.sqlite` by default. A fresh database creates its own secure JWT key if no explicit secret is configured.

`npm run dev` watches backend source; run `npm run build` again after changing frontend source. Stop the server with Ctrl+C. Never commit the `.env` file.

## 2. Enable genuine LLM features

The application runs without any paid provider, but the UI explicitly says **DATA MODE**. In that mode, commentary uses validated cricket templates, Q&A uses local intent matching with exact stored statistics, and chat uses a local profanity filter. This is a **fallback**, not a substitute for the challenge's LLM requirement.

Obtain your own Gemini API key and set these privately in `.env`:

```dotenv
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash
```

Alternatively configure a provider with an OpenAI-compatible chat completions endpoint:

```dotenv
AI_API_KEY=your_key_here
AI_BASE_URL=https://api.groq.com/openai/v1
AI_MODEL=llama-3.1-8b-instant
```

Restart the server. The match information endpoint reports `aiEnabled: true` when a key is configured. Provider availability depends on your key, model access, quota and network. Any provider failure falls back to a verified commentary line; Q&A falls back to local intent matching. Configured moderation fails closed with 503 if the LLM is unavailable. Never share the key with users or commit it to Git.

The app does not ask the LLM to generate numerical statistics: it selects one of three proven-safe ball descriptions and chooses a fixed intent for questions. The server computes the exact number from the current persisted innings; an unsupported question is refused. The model never has access to auth tokens, passwords or a database write tool. Chat messages are treated as untrusted input and are not rendered as HTML.

Before submitting, test the configured provider with:

```powershell
npm run check-ai
```

This makes real requests for commentary, moderation, question classification and summary ordering. A passing local mock test does not prove that a live provider key works. There is no key included in the ZIP. Use a model/quota capable of sustaining at least 24 delivery requests per minute, plus Q&A and moderation.

## 3. Admin setup

Public signup always assigns `fan`, ignoring any requested role. To create the initial administrator, privately configure `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` in your environment **before** starting the app. An existing fan with the same email is not promoted. Restart, sign in, and use the admin-only simulation control. Ordinary fans receive HTTP 403 from that endpoint.

## 4. Required API contract

All response bodies are JSON. Authentication returns a signed JWT; supply it as `Authorization: Bearer <token>`. Over and innings numbers are **one-based**; sequence numbers start at 1 and never reset, even on a new innings.

| Method | Endpoint | Body / result |
|---|---|---|
| GET | /api/health | `{"status":"ok"}` |
| POST | /api/auth/signup | `{email,password,name}` → `{token,user}` (201) |
| POST | /api/auth/login | `{email,password}` → `{token,user}` |
| GET | /api/auth/me | Authenticated user |
| GET | /api/matches | `{matches:[...]}` |
| GET | /api/matches/demo/balls?since=0 | `{balls:[...]}` in ascending sequence |
| WS | /ws?matchId=demo&since=0 | Each ball: JSON `{type:"ball",seq,...}`; replay then `ready` and live messages |
| POST | /api/matches/demo/predictions | Auth: `{innings,over,bucket}` → prediction |
| GET | /api/matches/demo/predictions | Auth: personal predictions |
| GET | /api/matches/demo/leaderboard | `{leaderboard:[...]}` |
| POST | /api/matches/demo/chat | Auth: `{text}` → message (201), abuse (422), rate limit (429) |
| GET | /api/matches/demo/chat | `{messages:[...]}` |
| DELETE | /api/matches/demo/chat/:messageId | Auth: owner only → `{deleted:true,id}` (200), other user (403), missing (404) |
| POST | /api/matches/demo/ask | `{question}` → `{answer,asOfSeq,grounded,aiEnabled}` |
| GET | /api/matches/demo/summaries | Three stored highlights per recent completed innings |
| GET | /api/push/key | Public VAPID key |
| POST / DELETE | /api/push/subscribe | Authenticated Web Push subscription / removal |
| POST | /api/matches/demo/simulate | Admin only; advances the match by one ball |

Prediction locks: the server exposes `score.predictionTarget` with the presently eligible next over. Predictions for already started or completed overs fail with 409. One prediction per fan per over is enforced by the SQL UNIQUE constraint. Correct bucket = 10, adjacent = 3, other = 0. A partial over or unplayed over ended by an all-out innings is void. No real-money betting.

WS messages may also carry `type: "chat"`, `"leaderboard"`, `"commentary"` or `"summary"`, `"chat_history"` and `"chat_deleted"`; clients should branch on the type. A chat snapshot is sent at every WebSocket reconnect, so deleted messages cannot return from old local state. A ready message marks the end of ordered replay. Public subscribers read scores, chat and rankings; authoring endpoints require authentication. The owner of a chat message can delete it after confirmation; the server erases the text, retains its ID to avoid reuse, and broadcasts a deletion event to all connected fans.

Example PowerShell check (no Postman needed):

```powershell
Invoke-RestMethod http://localhost:3000/api/health
Invoke-RestMethod http://localhost:3000/api/matches
Invoke-RestMethod "http://localhost:3000/api/matches/demo/balls?since=0"
Invoke-RestMethod -Uri http://localhost:3000/api/matches/demo/ask -Method Post -ContentType "application/json" -Body '{"question":"Who is the top scorer?"}'
```

## 5. Architecture / walkthrough

```text
React UI (mobile, cached scorecard)
      |   HTTPS REST + native WebSocket
      v
Node / Express server + ws hub
  |             |               |
  |             |               +--> Async constrained AI (Gemini / compatible)
  |             +--> Auth / prediction / chat / Q&A routes
  |
  +--> Simulator (2.5s) --> SQLite transaction --> WebSocket broadcast
                                |
                           users, balls, state,
                           predictions, chat, summaries
```

### How does reconnect replay work?

Every ball is committed together with updated score and any completed-over scoring in a SQLite transaction, before sending it to clients. The browser keeps its latest contiguous sequence number and reconnects with `since=<lastSeq>`. The server queries every row with `seq > since` ordered ascending, sends that replay and adds the socket to the live subscribers synchronously on the single Node event loop. No simulator tick can run between replay and registration. The browser ignores duplicate sequence numbers and reconnects if it detects a gap. In two-instance mode both hubs also subscribe to Redis; each socket tracks its own cursor, drops duplicate events and backfills gaps from the shared SQLite log. A 200 ms catch-up poll protects the ball feed from dropped cross-instance pub/sub events. Slow clients over a 1 MB outbound buffer are disconnected so they can replay later. Heartbeats remove stale connections.

### How do we stop AI from inventing stats?

The simulator is the only authority for events. Each ball has trusted fields and an accurate score snapshot. AI commentary selects from validated descriptions of those facts. Q&A uses LLM classification into a strict set of statistic intents; the server queries saved data and formats numbers itself. Unsupported questions are refused rather than answered from a general-purpose model. Each answer has an `asOfSeq` cursor. LLM work is asynchronously queued after the ball is committed and broadcast, so its latency or outage cannot stop the feed.

### How do predictions lock?

The server calculates the next available over from authoritative match state, not the browser clock. It synchronously validates the requested innings and over and inserts under a database UNIQUE constraint. At the sixth legal ball, it scores predictions from *all* runs in that over, including extras, in the same transaction as ball persistence. It then broadcasts the refreshed leaderboard to fans.

### What breaks at 100,000 fans?

The single process runs into socket memory, file-descriptor and network-egress limits first; replay spikes and synchronous SQLite queries then consume event-loop time. A production design would shard hubs across instances with a load balancer, use Postgres for durable shared records, Redis pub/sub or Streams for inter-hub broadcast and a single leader/worker for sequenced simulation. Use backpressure, batched/paginated historical reads, cached score snapshots, Redis-backed atomic rate limiting, signed auth, monitoring and a separate bounded AI queue. Pub/sub alone is not a replay store; always recover from the sequenced durable log. The optional two-instance setup demonstrates this pattern with Redis and a same-host shared SQLite volume. A multi-host production deployment would need a database such as Postgres rather than a SQLite file shared across separate hosts; the provided deployment also assumes one designated simulator, not automated leader election.

## 6. Automated tests

```powershell
npm test
```

The tests check legal-ball scoring, extras, innings rollover, bucket boundaries, duplicate/late predictions, points, all API endpoints, roles, rate limits, moderation, owner-only message deletion, deletion broadcast to 50 clients, legacy database migration, unsupported Q&A, persistence across restart and 50 concurrent WebSocket clients with replay. The suite also checks free hits, grounded player-specific questions, shared-storage prediction and rate limits across two hubs, missed pub/sub events, push subscription validation and notification payloads using an injected push sender, and service worker offline navigation and notification handlers. AI responses and push deliveries are mocked in their respective tests; the optional actual Redis test is skipped by default unless configured.

Run a separate load test against an actual running deployment:

```powershell
npm run load-test -- http://localhost:3000 50 4
# Replace the URL with your deployed HTTPS endpoint for the evaluator.
```

This opens 50 sockets, checks every live delivery with a 1-second arrival-spread limit, and reconnects one socket after missed deliveries. It prints creation-to-receipt latency as well, which depends on server and client clock synchronization.

## 7. Optional two-instance Redis demo

Install Docker Desktop and run this from the project directory:

```powershell
docker compose up --build
```

The load-balanced site is available at http://localhost:8080, and the two hubs at http://localhost:3000 and http://localhost:3001. Redis publishes ball, commentary, leaderboard and chat events between hubs. Both hubs share a SQLite volume; only app1 runs the simulator. Authentication keys, predictions, chat and rate limits are shared.

To run the real Redis integration test while Compose is running, open a separate terminal:

```powershell
$env:REDIS_TEST_URL = "redis://localhost:6379"
npm run test:redis
npm run load-test -- http://localhost:8080 50 4
```

The Docker/Redis service was not available in the development environment; the two-hub logic was verified through an injected pub/sub fixture. Run these commands to verify actual Redis transport before claiming G1. Stop the services with `docker compose down`. Do not use `-v` unless you want to erase the saved data.

## 8. Deployment

This is a long-running Node service, not a static frontend or a serverless-only function. Both the server and the built React client use the same origin; it accepts WebSocket upgrades at `/ws`. Deploy from a Git repository to a host supporting a long-running Node process, HTTPS/WSS, and persistent volumes. A Dockerfile and example Render blueprint are included.

1. Create your own GitHub repository, add its remote and push the project.
2. Create a web service from that repo using Node 24, build `npm ci && npm run build` and start `npm start`. Configure a persistent disk at `/var/data` and `DB_PATH=/var/data/krikbuzz.sqlite`.
3. Set a long random `JWT_SECRET`, the chosen AI provider key, and optional admin variables in the hosting dashboard's secret/environment variables. Set `TRUST_PROXY=1` only when behind a trusted, single reverse proxy.
4. Pick an always-on plan: a sleeping/free plan cannot guarantee one delivery every three seconds indefinitely. Inspect any charges before creating the service.
5. Open the service's HTTPS URL, test `/api/health`, then run the 50-client load test against that URL. Verify real AI commentary, grounded Q&A, and moderation.

The blueprint has not been deployed or validated against a live hosting account. Hosting is a remaining step.

## 9. Bonus and known limitations

- Installable PWA manifest and service worker cache the shell and last-known scorecard on the device. After one successful online visit, disconnect the network and reload to view the cached score; reconnect to replay.
- Real server-initiated Web Push for wickets: sign in, click the notification button and grant browser permission. The subscription and VAPID keys are persisted. Push can arrive when the site is closed, if the device/browser supports background push. Use HTTPS or localhost and configure a valid contact address in `VAPID_SUBJECT`. Delivery uses the browser's push service; external delivery and individual device behaviour have not been verified with a real subscription.
- Voice Ask the match uses the browser's Speech Recognition support (for example, Chrome or Edge where available). Click the microphone, grant permission, review the transcribed question and submit it. Typing is always available. Speech recognition may require an internet connection.
- Three grounded innings highlights are saved; the configured LLM selects their order. Verified highlights remain available when AI is offline.
- The simulated T5 innings loop includes legal balls, extras, wickets and free hits, but omits full professional match rules such as a chase target and official final result.
- Real provider access, a public always-on deployment, real Redis transport and external push delivery require separate verification. Local tests and mocked service checks do not establish remote-network performance.

## 10. Project tree

```text
krikbuzz-live/
  client/              React, CSS and PWA assets
  server/
    index.js           API, auth, WS hub and simulator
    store.js           Durable SQLite operations
    cricket.js         Ball and prediction rules
    ai.js              Constrained provider adapter
    answers.js         Grounded match statistics
    bus.js             Optional Redis pub/sub
    push.js            Server-side Web Push
  public/              Built frontend
  tests/               Unit and API contract tests
  scripts/             50-client load test and live AI preflight
  package.json
  .env.example
  Dockerfile
  compose.yaml
  nginx.conf
  render.yaml
```
