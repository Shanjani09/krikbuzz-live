# Final local verification

## Automated tests

Node.js 24.24.0, production Vite build: passed.

- 15 tests total: 14 passed, 0 failed, 1 skipped (actual Redis service required).
- Auth: signup, login, JWT verification, role enforcement, duplicate accounts and data persistence across restart.
- Score: ordered replay, legal-ball count, extras, free hit, innings rollovers and run-rate calculation.
- Predictions: unique entries, server-side locking and bucket points, atomic score update and leaderboard.
- Chat: rate limiting, moderation, ownership, deletion broadcast and migration of existing chat data.
- AI: model output constraints with mocked responses; stored-data answers, batting stats, last wicket, refusal cases and unavailable innings.
- Two hubs on shared storage: cross-instance auth, predictions, rate limit, chat, ordered replay and recovery of dropped ball events, with injected pub/sub transport.
- Push: authenticated subscriptions, invalid endpoint rejection, payload delivery to an injected sender, unsubscribe.
- PWA: service worker shell cache, offline navigation, push event handler and notification click handler tested in an isolated environment.

## Independent live load test

The default 2.5-second simulator ran against a locally started Node service with a fresh SQLite file:

| Ball sequence | Fans receiving the ball | Arrival spread |
| --- | --- | --- |
| 13 | 50/50 | 2 ms |
| 14 | 50/50 | 2 ms |
| 15 | 50/50 | 1 ms |
| 16 | 50/50 | 1 ms |

Worst observed local creation-to-receipt latency: 7 ms.
The disconnected client replayed two missed deliveries in order.
These local results are not a guarantee of remote production-network performance.

## Frontend

Production build passed. Compiled UI smoke test using a mock signed-in session confirmed the account menu does not sign the user out, profile details are shown, sign-out is explicit, active navigation is highlighted, only the chat owner's delete button is shown, confirmation works, and the correct DELETE request is sent. The earlier desktop browser check verified the updating score, commentary, scorecard, sign-in dialog and stored-data Q&A.

## External verification still required

- Configure your own LLM key, then run `npm run check-ai`. No real external LLM key was supplied.
- Run the optional real Redis test with Docker Compose and `REDIS_TEST_URL`.
- Deploy an always-on HTTPS/WSS service, then run the load test against its public URL.
- Verify actual browser push delivery, microphone permissions and offline behaviour on a supported device. Mock and isolated tests do not establish end-to-end external delivery.
