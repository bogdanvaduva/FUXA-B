# Verify report 022: Scaling settings in the editor

Date: 2026-12-15. Result: **green**. Verification gate approved 2026-12-15 by the project owner in advance
("make a plan, spec, task, implementation and verify. I approve them all").

Commits: `1c24fad0` (spec), `71fa687f` (TASK-001), `e337438c` (TASK-002), `1d1dead6` (TASK-003),
`8f6a86b8` (Build), `52f99d3e` (Redis check error fix), docs commit (TASK-004).

## Test runs

| Suite | Result |
|---|---|
| Server `npm test` with `FUXA_TEST_PG` and `FUXA_TEST_REDIS` (Windows, Node 22.23.3) | 2109 passing, 2 pending, 0 failing (baseline 2087: +22 new) |
| `test/scale/scaleSettings.test.js` + `scaleSettingsApi.test.js` (real Redis) | 22 passing |
| Client `node --test test/*.test.cjs` | 203 passing, 0 failing (baseline 198: +5 new) |
| Client lint (`npx eslint` on the 3 changed TypeScript files) | clean |
| Client `npm run build` | exit 0 (committed as Build `8f6a86b8`, stamp 3514 = its commit count) |

## Acceptance criteria

| AC | Evidence |
|---|---|
| AC‑1 saved, then used after a restart | `scaleSettingsApi.test.js` › *AC-1/AC-5: saves valid settings in mysettings.json, keeps the other keys…*; `scaleSettings.test.js` › *fromUser: reads the saved keys over settings.js…*, *main.js reads them after the other user settings*. Manual: in Chromium on a test server (port 1891, SQLite store) the tab saved role `front`, node `front-test`, Redis and window 250; after a restart the log said `scale: scaled mode, node front-test, role front` and the tab showed *Scaled mode on: role front, node front-test, state waiting* with the reason (no PostgreSQL store) and no restart needed. |
| AC‑2 invalid values refused, file unchanged | `scaleSettingsApi.test.js` › *AC-2: refuses invalid values with one error per field…*; `scaleSettings.test.js` › *reports every invalid field…*, *refuses a shard lease shorter than 2 s plus two heartbeats…*, *checks the Redis address, the Sentinels and the master name*. Client: `scale-settings.test.cjs` › *the checks report the fields the server reports*. Manual: `http://bad` marked under the address field, no request sent. |
| AC‑3 password never sent, kept, cleared | `scaleSettingsApi.test.js` › *AC-3: GET never contains the password…*, *GET /api/settings: no Redis password for an administrator…, no scale in the public copy*; `scaleSettings.test.js` › *the browser copy has no password, URL password, Sentinel password or TLS material*, *keeps the saved password when none is given…*. Manual: after Save the field showed *(saved)*. |
| AC‑4 environment overrides shown | `scaleSettingsApi.test.js` › *AC-4/FR-5: shows the environment overrides, the state in use and the storage type*. |
| AC‑5 restart needed vs window at once | `scaleSettingsApi.test.js` › *AC-1/AC-5…* (`restartRequired`, `changes`), *AC-5: the live-value window applies at once…*; `scaleSettings.test.js` › *lists the settings that need a restart, not the live-value window…*. Manual: *Saved, applied at the next restart of this server: scale.enabled, scale.role, …* shown after Save. |
| AC‑6 Test Redis | `scaleSettingsApi.test.js` › *AC-6: tests Redis with the saved password when the field is empty…* (success, error without the password, time limit, invalid input, file unchanged); *Test Redis against a real Redis* › *answers ok for the test Redis and the error for a closed port* (`ECONNREFUSED`). Manual: *Redis answered (redis://127.0.0.1:56379) in 66 ms*; `redis://127.0.0.1:1: connect ECONNREFUSED 127.0.0.1:1`. |
| AC‑7 administrators only | `scaleSettingsApi.test.js` › *AC-7: every route answers 401…* (no file written, no PING). |
| AC‑8 dialog OK keeps them | `scaleSettingsApi.test.js` › *the dialog OK keeps the saved scaling settings, whatever it sends*; `scale-settings.test.cjs` › *the tab has its own Save and Test, OK does not send it…*. Manual: OK pressed after Save in Chromium, `scale`, `liveValues` and `daqQueue` of `mysettings.json` unchanged. |
| AC‑9 suites, lint, build, browser, docs | Runs above; Chromium run of the built client with no console errors except the browser's own line for the expected 502 of the failed Redis test. Docs: `docs/HowTo-Scaling.md` (*From the editor*, limits table), `docs/Settings.md`, `docs/index.md` (Known limitations: one item added), `CHANGELOG.md` (Added, three Fixed), `AGENTS.md`. |

## Found and fixed during verification

- **Redis password disclosure**: `GET /api/settings` sent `scale.redis.password` to administrators and the whole
  `scale` block to every user (public copy). Fixed in TASK-001 (sanitizer, public copy).
- **Saved keys ignored**: `main.js` never read `scale`, `liveValues`, `daqQueue` from `mysettings.json`. Fixed in
  TASK-001.
- **Unhelpful Redis error**: the PING reported `Connection is closed.` for a refused connection (also in the
  start-check log of spec 021). `runtime/scale/redis.js` now reports the connection error (`52f99d3e`).
- **Empty address from an empty answer**: the client form defaulted the address to empty, which the server
  refuses; it defaults to `redis://127.0.0.1:6379` like `settings.default.js` (found by the client test).

## Open points

- The settings are per server (ADR-001): values that must match across a cluster are not checked across
  servers. Listed in Known limitations.
- The Sentinel fields and *Clear* were checked by unit tests (form mapping, server validation and merge), not
  clicked in the browser run.
