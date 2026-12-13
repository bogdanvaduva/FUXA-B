# Tasks 012

| Task | Content | Acceptance |
|---|---|---|
| TASK‑1201 | `tag-permission.js` → factory (default instance + `create()`); devices manager owns one index per instance (default instance for the open project), exposed as `devices.tagPermission`. Unit: instance isolation | **Given** two instances, **then** restrictions are independent (AC‑1) |
| TASK‑1202 | Runtime threading: `scopeOf` carries `tagPermission`; write/DAQ/subscribe/broadcast paths use the scope/project index; read‑filter cache keyed also by instance | **Then** existing runtime/gateway/tag suites pass (AC‑3) |
| TASK‑1203 | Persistent backfill: append‑log file in the agent (load on start, truncate after send, rewrite on overflow/filter), `gateway.backfillFile` setting. Test: stop/start agent with same file, samples still backfill, file empty after | **Given** a restart with a non‑empty buffer file, **then** AC‑2 |
| TASK‑1204 | Docs (HowTo‑Gateway, Architecture, `docs/index.md`, CHANGELOG) + full gates | **Then** the two limitations are removed from the docs (AC‑3) |
