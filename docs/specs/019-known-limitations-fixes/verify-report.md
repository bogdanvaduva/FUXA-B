# Verify report 019: Fixes for four known limitations

| | |
|---|---|
| Gate | **Green** (awaiting human approval) |
| Date | 2026-12-14 |

## 1. Test runs

| Suite | Result |
|---|---|
| Server (mocha, all of `server/test`, with `FUXA_TEST_PG`) | 1882 passing, 2 pending, 0 failing |
| Client (`node --test test/*.test.cjs`) | 187 passing, 0 failing |
| Client lint (`npx eslint` on the changed `.ts` files) | clean |
| Client build (`npm run build`) | succeeds |

## 2. Acceptance criteria

| AC | Evidence |
|---|---|
| AC-1 | `server/test/api/repeaterUrlServer.test.js` (8 tests): saved URL fetched with the data path; navigation line filtered per user with children; line permission 403 before any fetch; CSV like the client; 404 for a line without the option, a DB line, an unknown line; 502 for HTTP errors, invalid JSON, relative URL; time and size limits; GitHub mapping and refused schemes |
| AC-2 | `server/test/api/elementVisibility.test.js` "spec 019: SQLite cancels a view slower than the time limit and hides its elements; the others are decided" (an endless recursive view, limit 300 ms; the store answers afterwards) |
| AC-3 | `server/test/storage/pluginList.test.js` "spec 019 PostgreSQL: a record or removal notifies the other servers, whose listener reports plugins"; `server/test/runtime/pluginsStartOrder.test.js` "spec 019: ..." (4 tests: sync without reload, restart after an install, coalesced notices, sync after reconnection) |
| AC-4 | `server/test/gateway/gateway.test.js` "spec 019: the gateway installs the plugins of its devices listed by the main server before they start" and "... a config without plugins (older main server) ..."; `server/test/plugins/pluginsStoreSync.test.js` "spec 019: ..." (3 tests: `requiredBy`, `ensureInstalled`, autoInstall off and invalid entries) |
| AC-5 | `server/test/gateway/gatewayPhases.test.js` "spec 019: after a main server restart, the samples of a chunk sent again that DAQ has already stored are dropped" (one query per tag, span of the chunk) and "spec 019: a backfill is saved when DAQ cannot be read" |
| AC-6 | §1 |

## 3. Limits

* Backfill: two servers that write different DAQ storages (for example a local SQLite DAQ each) can
  still both store a resent sample: each storage then has it once. A sample whose timestamp DAQ
  holds with another value is treated as stored.
* URL lines on the server: absolute http(s) only; relative proxy paths are resolved by the browser.
  The URL is in the project data, readable by clients; keep it on a network only the server reaches
  when the rows must stay private.
* Plugins: a package installed with `npm` by hand is still not recorded (known limitation kept).
  Nothing is uninstalled when another server removes a plugin (unchanged from spec 018).
* The phases of this spec were run in one piece at the user's request to fix the known limitations;
  this report is the gate for human approval.
