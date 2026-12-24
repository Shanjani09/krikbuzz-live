# Krikbuzz Live — Architecture

## Overview

Krikbuzz Live is an original mobile-first simulated cricket match centre. The frontend uses React and Vite. A Node.js/Express backend serves both the built frontend and REST routes, and uses the ws library for WebSocket connections. Node's SQLite module provides persistence. Gemini or a compatible LLM provider handles constrained AI tasks.

```mermaid
flowchart TD
    Fan[React client] <-->|WebSocket| Hub[WebSocket hub]
    Fan -->|REST requests and JWT| API[Express API]
    Simulator[Ball simulator: 2.5s] --> Engine[Cricket rules]
    Engine --> DB[(SQLite)]
    API <--> DB
    DB --> Hub
    Engine --> Queue[Bounded asynchronous AI queue]
    Queue --> LLM[LLM provider]
    LLM --> Queue
    Queue --> DB
    Queue --> Hub
    Hub <--> Redis[Optional Redis pub/sub]
    DB --> Push[Web Push notifications]
```

## Source modules

| File | Responsibility |
| --- | --- |
| `client/src.jsx` | Responsive match centre, authentication, prediction, chat, Q&A, replay cursor, voice input |
| `client/static/sw.js` | PWA shell cache, offline navigation, background push notification handlers |
| `server/index.js` | Express routes, JWT middleware, simulator timer, WebSocket hub, async AI queue |
| `server/cricket.js` | Legal deliveries, extras, wickets, overs, run rate, free hits and prediction scoring |
| `server/store.js` | SQLite schema, transactions, replay queries, predictions, chat and rate limits |
| `server/ai.js` | LLM request adapter, constrained commentary, moderation, question intent classification |
| `server/answers.js` | Computes grounded answers from stored innings, players and deliveries |
| `server/bus.js` | Optional Redis pub/sub for communicating with other hubs |
| `server/push.js` | Validates subscriptions, persists VAPID keys and sends wicket notifications |

## Storage and ball lifecycle

The simulator emits a delivery every 2.5 seconds by default. The engine applies the delivery to the current innings. Wides and no-balls add runs without advancing the legal-ball count. The score and global sequence number are updated in a transaction. The resulting event is stored in the balls table before the WebSocket hub broadcasts it.

SQLite tables store users, matches, balls, predictions, chat, settings, summaries, rate limits and push subscriptions. The ball primary key is (matchId, seq). The prediction uniqueness constraint is (matchId, userId, innings, overNo).

The simulator alternates independent five-over innings and keeps running with the same demo match ID. It is a simplified exhibition simulator, not a complete professional match engine.

## Reconnection and delivery guarantees

1. The browser records the latest contiguous ball sequence it received.
2. When a connection is interrupted it reconnects to /ws?matchId=demo&since=LAST_SEQ.
3. The server reads all stored events after that cursor in ascending order.
4. After replay, the socket is registered for live messages. The ready event marks the end of replay.
5. The browser ignores duplicates and reconnects if it detects a gap.

Within one instance, replay and registration run synchronously on the Node event loop, avoiding an intervening simulator tick. In the optional two-instance mode, both hubs share the durable log and broadcast over Redis. Each socket tracks its sequence and recovers gaps; a 200 ms sync poll also recovers missed ball events. Slow sockets above the configured outbound buffer limit are disconnected so they can replay later. Heartbeats detect stale sockets.

## Security, predictions and chat

Signup always creates a fan account; admin creation is controlled by private server environment variables. Passwords are hashed with bcrypt. Signed JWTs authenticate requests, and server-side roles restrict the simulate endpoint.

Prediction targets are computed from server match state. An over locks as soon as its first delivery starts, including extras. The transaction rejects duplicate and late predictions and assigns 10 points for a correct bucket, 3 for an adjacent bucket and 0 otherwise. Completed-over points and the ball are committed together.

Chat requires authentication. The SQLite-backed rate limiter accepts no more than five attempts in ten seconds per fan. Local abuse filtering and configured AI moderation block abusive messages with HTTP 422. If configured AI moderation is unavailable, posting fails closed with HTTP 503. Only the original author can delete a message; deletion is broadcast to connected clients.

## AI grounding

The LLM is not allowed to invent a score or answer directly from its general knowledge. The commentary adapter provides trusted ball facts and three validated phrases; the model selects an indexed phrase. For match Q&A the model chooses a supported intent, and the backend computes the requested statistics from stored data. The answer includes an asOfSeq cursor. Unsupported questions are refused.

AI work is queued after the ball transaction and broadcast. If a commentary request fails, a verified template remains available. This ensures provider latency does not delay scores. Three factual highlights are stored when an innings ends, and configured AI can order the highlights.

When an API key is absent, the app explicitly uses fallback data mode. A configured key and sufficient API quota are required to demonstrate live LLM features throughout the event.

## Scaling towards 100,000 fans

A single node will first face connection/file-descriptor limits, outbound network traffic, memory pressure and heavy replay reads. For a production system, use a load balancer, multiple WebSocket hubs, a shared durable Postgres event store, Redis pub/sub, a single simulation leader and separate AI workers. Use backpressure, batched replay, monitoring and cached score snapshots. Redis alone does not replace the durable ball history.

The supplied Docker Compose example has two hubs on the same host sharing a SQLite volume, one designated simulator and Redis. It is a demonstration, not a production-scale or multi-host system.

## Verification and deployment

The local test suite completed with 14 passes, no failures and one skipped real Redis test. In a separate local load test, 50 WebSocket clients received four consecutive balls; maximum arrival spread was 2 ms and two missed balls replayed in order. See TEST_RESULTS.md for details. These results are local measurements, not guarantees for public internet traffic.

For a persistent always-live service use an always-on host with a persistent disk; a sleeping plan with an ephemeral filesystem does not provide the required durability. Real LLM access, public performance, Redis transport and external push delivery require separate verification. Keep secrets in server environment variables, not in the repository.
