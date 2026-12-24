# Local verification

- Production frontend build: succeeded using Vite.
- Automated suite: 8 tests passed, 0 failed.
- The contract integration test verified JWT signup/login, role enforcement, health/matches/replay, duplicate and late prediction rejection, 10-point scoring, leaderboard, 422 abusive chat, 429 chat rate limiting, Q&A refusal, restart persistence, and 50 WebSocket clients.
- Independent live load test against a locally running Node server at the default 2.5-second delivery interval:
  - 50/50 clients received sequence 13 (1 ms arrival spread)
  - 50/50 clients received sequence 14 (1 ms arrival spread)
  - 50/50 clients received sequence 15 (2 ms arrival spread)
  - 50/50 clients received sequence 16 (1 ms arrival spread)
  - Worst observed creation-to-receipt latency: 3 ms on the local host.
  - Disconnected client replayed 2 missed deliveries in sequence.
- Browser QA: desktop layout, continuously updating scoreboard, scorecard tab, top-scorer Q&A, and sign-in dialog visibly verified.
- AI adapter response constraints verified with a mock response. Real LLM testing requires the user's provider key and remains pending.
- External deployment and production-network latency have not been tested. Mobile CSS, PWA offline, and notification behaviour were implemented but have not received exhaustive device testing.

Local measurements do not establish a remote-network SLA. Re-run the included load test on your final public URL.

## Profile / navigation / chat update

- Production build passed; updated automated suite: 9/9 passed.
- Verified the Leaderboard navigation item stays highlighted in the desktop browser preview.
- Tested profile menu, explicit sign-out and chat delete controls in a compiled UI smoke test using a mock signed-in session.
- Contract test confirmed deletion is authenticated, owner-only, broadcast to 50 clients and persisted after restart. Migration test confirmed existing accounts and active chat rows survive the schema upgrade.
