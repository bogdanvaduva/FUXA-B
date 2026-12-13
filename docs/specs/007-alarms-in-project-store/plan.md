# Plan 007: Alarm state and history in the projects database

Approved PRD: [prd.md](prd.md). Approved 2026-12-13 as proposed, including the open questions
(state copied but history not copied to a new project; a failed legacy copy is retried on the next
start; large histories are copied in full).

## Architecture

```
settings.storage.type ──► runtime/project/prjstorage.js (facade, backend selection, switchTo)
                                │
                                ├── storage/sqlite   (<workDir>/project.fuxap.db)
                                └── storage/postgres (settings.storage.postgres.schema)
                                        │  both backends own, on the same connection:
                                        │  alarmstate, alarmchronicle, alarmstore marker
                                        │  every row scoped by the backend's active projectId
                                        ▼
runtime/alarms/index.js (AlarmsManager, unchanged interface)
        │  runtime/alarms/alarmstorage.js — adapter with today's module API
        │  (init/getAlarms/getAlarmsHistory/setAlarms/clearAlarms/clearAlarmsHistory/removeAlarm/close)
        └──► prjstorage alarm methods (facade)     alarms.fuxap.db ──copy once──► alarm methods
```

* **The project storage backends own the tables.** Both backends create the alarm tables
  idempotently on every `init` — SQLite in its existing `CREATE TABLE IF NOT EXISTS` block,
  PostgreSQL inside the existing startup lock next to the additive `permission` column (its
  `schema.sql` only runs for brand-new schemas). The alarms module keeps no database connection
  of its own.
* **Dedicated backend methods, presented by the facade** — `getAlarmState/setAlarms/...` shaped
  after the current `alarmstorage` API, scoped by the backend's active project (optional `pid`
  like `getSection`). The alarm tables are **not** `TableType` key/value tables: `clearProject`
  would wipe them on every project save and `exportTables` would drag the unbounded chronicle
  into every project copy. See [ADR-001](adr/ADR-001-dedicated-alarm-tables.md).
* **One connection per store** (the facade's), so SQLite has a single writer and a project switch
  only re-inits the backend — the alarms then read the new project's rows with no pid bookkeeping
  in the alarms module. See [ADR-002](adr/ADR-002-through-the-project-storage-facade.md).
* **No `fuxa_project` NOTIFY for alarm writes**: they are high-frequency operational rows, and
  every other instance already reloads alarm definitions through the existing definition-change
  notifications. Alarm history/state of the *standby* is not refreshed live, as today.
* **Legacy copy-once** runs inside the adapter's `init` (only reached when the alarms manager
  starts, i.e. only on the processing/active server): read `alarms.fuxap.db` read-only, insert
  state+history for the active project in one transaction, then set a marker row in the new
  store. The marker is set only on success; clearing alarms/history never clears it. Details and
  switch/copy/delete semantics: [ADR-003](adr/ADR-003-legacy-copy-and-switch-semantics.md).
* **Switch coordination lives in the facade**: `switchTo` (live and the startup copy in `init`)
  copies the alarm tables together with the project — re-keyed by project **name** in the target
  store, never by raw `project_id` (ids are per-store). Same-store copy to a new project copies
  the current state only (approved Q1). `deleteProject` removes the project's alarm rows in both
  backends (and their backups include the new tables). Copying a whole store file/schema backup
  carries them automatically (SQLite `VACUUM INTO`; the PostgreSQL backup table list gains them).
* **Startup ordering**: `project.init` is fire-and-forget in `runtime.init`, while alarms start
  later through `startProcessing`. The adapter therefore waits for the facade/backend to be
  initialized (active project resolved) instead of failing — the exact mechanism (facade ready
  promise vs. the manager's existing INIT retry) is a design-phase choice; no error spam either way.
* **Guards that enumerate project tables** gain the new names: the DAQ-on-project-connection
  table-name refusal (`runtime/storage/daq-connection.js`) and the PostgreSQL reader-login
  safety check must treat the alarm tables as project tables.
* **No client, settings or API changes.** `settings.storage.type` remains the only switch; the
  alarms REST/script/Node-RED/report surface is unchanged because the manager interface is.

## Work packages

| WP | Content | Covers |
|---|---|---|
| WP-1 | Both backends: create alarm tables+marker idempotently; alarm state/history methods (`pid`-scoped, default active project); `deleteProject` cleanup; backup table lists. Contract documented in `storage/interface.md`. | FR-1, FR-2, FR-5 |
| WP-2 | Facade: forward alarm methods; `switchTo`/startup-copy coordination (same-project full copy re-keyed by name; new-project state-only copy); failure paths keep the previous store. | FR-4, FR-2 |
| WP-3 | `alarmstorage.js` rewritten as the adapter over the facade (same exported API): readiness wait, legacy copy-once with marker and retry-on-failure, log line naming the projects database. | FR-1, FR-3, FR-8 |
| WP-4 | Manager/facade wiring: fix the `_init` error label, verify `reset()`/LOAD after a project switch reads the new project's rows, HA start/stop re-init is a no-op rebind. | FR-2, FR-7 |
| WP-5 | Tests: migrate the five suites that init `alarmstorage` directly; new backend tests (both backends, PostgreSQL gated as today), legacy copy-once/clear/no-recopy/retry tests, isolation, delete-project and switch-copy tests; update proxyquire dependency maps (`test/helpers/live-runtime.js`, integration suites loading `runtime/index.js`). | AC-1…AC-9 |
| WP-6 | Docs: `docs/storage-schema.md` (alarm tables join the single-store schema; `alarms.fuxap.db` leaves the separate-stores list), `docs/Settings.md`, the stale comment in `server/settings.default.js`, `CHANGELOG.md` Unreleased. No settings version bump (nothing added). | FR-8 |

## Risks / design-phase verifications

* PostgreSQL schemas that already exist never re-run `schema.sql` — table creation must be in the
  every-init path under `withInitLock`, proven by a test against a pre-existing schema shape
  (the test suites' PostgreSQL fixtures).
* Cross-backend pid mapping: `importTables` inserts source `project_id`s for key/value rows
  today; the alarm copy must map by project name and the design must prove the surrounding flows
  (fresh target, `use`, `empty`, copy-to-new-name) against the existing switch tests.
* The legacy copy races between two servers starting at once on one PostgreSQL store: guarded by
  checking/setting the marker inside one transaction; residual risk accepted (non-HA double-active
  is already unsupported for alarms).
* A downgrade to a pre-007 build ignores the new tables and reads the stale `alarms.fuxap.db`
  again — accepted, and the reason the legacy file is kept untouched (see ADR-003).
* Alarm writes must stay off the `fuxa_project` NOTIFY channel and out of `clearProject`, or
  every project save / every alarm toggle would disturb the other instances.

## Decisions

* [ADR-001](adr/ADR-001-dedicated-alarm-tables.md): dedicated alarm tables owned by the project storage backends, not key/value `TableType` tables.
* [ADR-002](adr/ADR-002-through-the-project-storage-facade.md): alarms go through the prjstorage facade on its single connection, not a separate alarm store/connection.
* [ADR-003](adr/ADR-003-legacy-copy-and-switch-semantics.md): copy-once legacy migration with a marker, and which rows follow switch/copy/delete.
