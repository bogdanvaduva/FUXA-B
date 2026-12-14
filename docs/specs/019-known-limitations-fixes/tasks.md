# Tasks 019 — Fixes for four known limitations

## TASK-001 Backfill checked against DAQ (FR-5, AC-5)

`server/runtime/devices/gatewayproxy/index.js`: backfill events are queued and applied in batches;
`_storedTimestamps` reads `runtime.daqStorage.getNodeValues(tag, from, to)` once per tag of the
batch; samples whose timestamp DAQ holds are dropped. Tests: `test/gateway/gatewayPhases.test.js`
"spec 019: ...".

## TASK-002 SQLite visibility time limit (FR-2, AC-2)

`server/runtime/project/storage/sqlite/index.js`: `_openVisibilityReader` (read-only connection per
evaluation), `_visibilityAll` (interrupt after `VISIBILITY_TIMEOUT_MS`, overridable in tests by
`visibilityTimeoutMs`). Test: `test/api/elementVisibility.test.js` "spec 019: SQLite cancels a view
slower than the time limit ...".

## TASK-003 Plugins synced while running (FR-3, AC-3)

`server/runtime/project/storage/postgres/index.js` (`_notifyPlugins`, listener `plugins: true`),
`server/runtime/plugins/index.js` (`syncWithStore` resolves `{ installed }`),
`server/runtime/index.js` (`_syncRecordedPlugins`). Tests: `test/storage/pluginList.test.js`
"spec 019 PostgreSQL: ...", `test/runtime/pluginsStartOrder.test.js` "spec 019: ..." (harness
`env.pluginsInstalled`, `env.pluginsSyncDelay`).

## TASK-004 Plugins of the gateway devices (FR-4, AC-4)

`server/runtime/plugins/index.js` (`requiredBy`, `ensureInstalled`), `server/runtime/gateway/hub.js`
(`plugins` in the config and its revision), `server/runtime/gateway/protocol.js` (doc),
`server/gateway/agent.js` (`_ensurePlugins` before `_applyConfigNow`). Tests:
`test/plugins/pluginsStoreSync.test.js` and `test/gateway/gateway.test.js` "spec 019: ...".

## TASK-005 URL lines loaded on the server (FR-1, AC-1)

`server/runtime/project/repeater-url.js` (new), `GET /api/daq/url/repeater` in
`server/api/daq/index.js`; client `RepeaterDataLine.url_server`, `RepeaterUtils.isServerUrl` and
`getItems`, line dialog checkbox and Access button, `en.json` keys. Tests:
`test/api/repeaterUrlServer.test.js`.

## TASK-006 Docs (FR-6)

`docs/index.md`, `docs/HowTo-Repeater.md`, `docs/Settings.md`, `docs/HowTo-Gateway.md`,
`CHANGELOG.md`, `AGENTS.md`.
