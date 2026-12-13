# Design 007: Alarm state and history in the projects database

Approved PRD: [prd.md](prd.md); architecture and decisions: [plan.md](plan.md),
[ADR-001](adr/ADR-001-dedicated-alarm-tables.md),
[ADR-002](adr/ADR-002-through-the-project-storage-facade.md),
[ADR-003](adr/ADR-003-legacy-copy-and-switch-semantics.md). Tables and row shapes:
[data-model.md](data-model.md).

## 1. `runtime/project/storage/tables.js`

Add the alarm table names as their own constant — deliberately **not** in `TableType`,
`ScopedTables` or `ClearableTables` (ADR-001):

```js
const AlarmTableType = {
    STATE: 'alarmstate',
    CHRONICLE: 'alarmchronicle',
    META: 'alarmmeta',
};
```

## 2. Backends (`storage/sqlite/index.js`, `storage/postgres/index.js`)

Both backends implement the same alarm methods; the contract is added to
`runtime/project/storage/interface.md` ("Alarm tables" section). Common rules:

* `pid` is optional everywhere; `undefined`/`null` means the backend's active project, mutated
  for each call — exactly like `getSection(table, name, pid)`.
* No method sends the `fuxa_project` NOTIFY (operational rows, processing server only).
* Reads reject with the error; writes run in one transaction, roll back on error and reject with
  the error (the adapter logs with the historical `alarmsstorage.*` messages).

| Method | Resolves | Behaviour |
|---|---|---|
| `getAlarmState(pid?)` | state rows | `SELECT nametype,type,status,ontime,offtime,acktime FROM alarmstate WHERE project_id = ?` |
| `setAlarmRows(rows, pid?)` | — | one transaction; per row: upsert the state row (`ON CONFLICT (nametype, project_id) DO UPDATE`), upsert the chronicle row by `(project_id, nametype, ontime)` — `UPDATE …` first, `INSERT` when it matched 0 rows (identical semantics to today's subquery-`Sn` replace, including never matching a NULL `ontime`); then, if `row.toremove`, delete the state row |
| `getAlarmHistory(from, to, pid?)` | chronicle rows | `WHERE project_id = ? AND ontime BETWEEN ? AND ? ORDER BY ontime DESC` |
| `clearAlarms(all, pid?)` | — | delete the project's state rows, and its chronicle rows too when `all` — one transaction |
| `clearAlarmsHistoryBefore(before, pid?)` | — | delete the project's chronicle rows with `ontime < before` |
| `removeAlarmState(nametype, pid?)` | — | delete one state row |
| `getAlarmMarker()` / `setAlarmMarker()` | `string \| null` / — | the `alarmmeta` row `legacyCopied` (store-wide, no `pid`); set writes the current ISO time |
| `importLegacyAlarms(stateRows, chronicleRows, pid?)` | `{ copied, state, chronicle }` | one transaction; inserts nothing and resolves `copied: false` when the project already has any state or chronicle row; otherwise inserts all rows preserving `sn`, fixes sequences (PostgreSQL `setval`), resolves `copied: true` with counts |
| `exportAlarmTables()` | `{ state, chronicle, marker }` | all projects, rows include `project_id` (state rows also keep column order by insertion: SQLite `rowid`, PostgreSQL `sn` is the chronicle order) |
| `importAlarmTables(data)` | — | replace-all: resolve/create target projects **by name** (a missing project is created with its source id when that id is free, else a fresh id), delete all alarm rows, insert with mapped ids preserving `sn`, fix the `projects` and `alarmchronicle` sequences on PostgreSQL. Marker row replaced from `data.marker` |
| `exportAlarmProject(pid?, { history })` | `{ state, chronicle }` | one project (default active); `chronicle: []` unless `history` is true |
| `importAlarmProject(data, pid?)` | — | replace the target project's state rows with `data.state`; replace its chronicle rows only when `data.chronicle` is non-empty |

Table creation, every init:

* **SQLite**: the three `CREATE TABLE IF NOT EXISTS` + two chronicle indexes and the state index
  join the existing exec block in `_bind` (runs on every init, so existing files gain the tables).
* **PostgreSQL**: the same DDL is added to `storage/postgres/schema.sql` (fresh schemas and the
  migration tool, §7) **and** executed on every init inside the existing `withInitLock` block,
  after the `permission` column `ALTER` — existing schemas never re-run `schema.sql`. The DDL
  text lives in one module-level constant in `postgres/index.js` used by that block; `schema.sql`
  carries the same statements for documentation/fresh installs.

`deleteProject` (both backends): inside its existing transaction, delete `alarmstate` and
`alarmchronicle` rows for the project (before the `projects` row — PostgreSQL FK), and include
both tables (and `alarmmeta`, PostgreSQL only — SQLite backs up the whole file via `VACUUM INTO`)
in the backup copy. The resolved `rows` count stays the key/value count as today; alarm rows are
deleted but not counted.

`importTables` (PostgreSQL backend): its backup-schema copy list gains the three alarm tables
(guarded by `to_regclass` so a pre-007 schema shape cannot break it). SQLite needs nothing
(`VACUUM INTO` copies the file). `importTables` otherwise keeps replacing only key/value tables;
the alarm tables of the target are replaced by the facade's explicit alarm import (§3).

`PROJECT_TABLE_NAMES` (PostgreSQL reader-safety check) gains `alarmstate`, `alarmchronicle`,
`alarmmeta`.

## 3. Facade (`runtime/project/prjstorage.js`)

* Forward every backend alarm method (`getAlarmState`, `setAlarmRows`, `getAlarmHistory`,
  `clearAlarms`, `clearAlarmsHistoryBefore`, `removeAlarmState`, `getAlarmMarker`,
  `setAlarmMarker`, `importLegacyAlarms`, `exportAlarmTables`, `importAlarmTables`,
  `exportAlarmProject`, `importAlarmProject`).
* `whenReady()`: `init()` stores its promise in a module variable as its first action and
  `whenReady` returns it (resolved `true` when never called). Used by the alarm adapter (§4)
  because `runtime.init` starts `project.init` fire-and-forget while alarms start later through
  `startProcessing`.
* `_copy(from, to)` (used by the startup `_initWithCopy` and `_copyLegacySqlite`) also transfers
  the alarm tables: export from `from` **before** anything is closed/imported, import into `to`
  after its `importTables` succeeds. A failure rejects `_copy` and the existing keep-previous-store
  handling applies (its transaction leaves the target alarm tables untouched).
* `switchTo`:
  * cross-backend / other-connection copy branches: capture `exportAlarmTables()` at the same
    point where `data` (key/value export) is captured — before the source backend closes — and
    `importAlarmTables` right after the target's `importTables` succeeds, inside the same `try`
    (failure reopens the previous store through the existing path). `use`/`empty` move nothing.
    The resolved/returned `rows` count and log lines are unchanged.
  * same-store copy-to-another-project branch: capture
    `exportAlarmProject(undefined, { history: false })` together with the existing
    `exportProject()`, and `importAlarmProject` after `importProject` succeeds (the existing
    "target already has data" refusal still happens before any import; on failure the existing
    restore-previous-project `catch` applies, and the alarm import transaction rolled back).

## 4. `runtime/alarms/alarmstorage.js` — adapter over the facade

Same path and exports (`init`, `close`, `getAlarms`, `getAlarmsHistory`, `setAlarms`,
`clearAlarms`, `clearAlarmsHistory`, `removeAlarm`). It requires `../project/prjstorage` directly
(no cycle — the facade never requires the alarms module) and keeps no database handle.

* `init(settings, logger)`:
  1. `_ensureStore()`: when the facade has no current store, or this adapter was closed,
     `await prjstorage.init(settings, logger)`; otherwise `await prjstorage.whenReady()`. Double
     init with the same settings (explicit test init + manager `INIT`) is a no-op.
  2. Resolve whether `<workDir>/alarms.fuxap.db` exists (the historical resolve value).
     Pathological guard: with the SQLite storage, if that file *is* the project file
     (`storage.getStorage(settings).describe(settings).file`), skip the copy and set the marker.
  3. `_copyLegacyOnce()` (below). Failures are logged (`alarmsstorage.failed-to-copy-legacy: …`)
     and swallowed — init still resolves, the marker stays unset, the next start retries (PRD Q2).
  4. Log `alarmsstorage.connected-to projects database (<describe>).` from
     `prjstorage.getCurrent()` (FR-8), mark ready, resolve the legacy-existed flag.
* `_copyLegacyOnce()`: marker present → done. No legacy file → set marker, done. Otherwise read
  the legacy file **read-only** (`sqlite3.OPEN_READONLY`, precedent: the SQLite backend's
  `_readProjectTitle`): `SELECT * FROM alarms`, `SELECT * FROM chronicle ORDER BY Sn`; a
  "no such table" error is treated as an empty legacy database (copy nothing, set marker, warn).
  Then `prjstorage.importLegacyAlarms(state, chronicle)` for the active project and
  `setAlarmMarker()` — setting the marker even when `importLegacyAlarms` reports `copied: false`
  (rows already there converge to "done"). On success log the copied counts.
* `setAlarms(alarms)`: map each alarm to a write row (data-model.md), empty list resolves
  immediately (parity), otherwise one facade call; on error roll back happens in the backend,
  the adapter logs `alarmsstorage.failed-to-set: …` and rejects without a value (parity).
* `getAlarms()` / `getAlarmsHistory(from, to)` (`from || 0`, `to ?? MAX_SAFE_INTEGER` as today) /
  `clearAlarms(all)` / `clearAlarmsHistory(dt)` (`dt.getTime()`) / `removeAlarm(alarm)`:
  straight facade forwards; before a successful init, `getAlarms` rejects `false` (parity with
  today's `!db_alarms` guard).
* `close()`: marks the adapter closed and closes the facade (`prjstorage.close()`); resolves.
  Production never calls it (the process owns the facade) — it exists for the test suites that
  re-init the storage per test, as today. The next `init` re-initialises the facade through
  `_ensureStore()`.

## 5. `runtime/alarms/index.js`

No behavioural change. One fix: the `_init` failure log says `project.prjstorage.failed-to-init`
today (copy-paste) → `alarms.alarmstorage.failed-to-init`. Everything else — the
INIT→LOAD→IDLE state machine, `reset()` after device/alarm changes, the `clearAlarms` flag on
`restart(true)` (clears only the running project's *state*, chronicle preserved, as today),
acknowledgement, actions, retention — reads and writes through the adapter unchanged. Note the
consequence for live storage switches: `runSwitch` ends in `restart(true)`, which clears the
copied state rows on first load exactly as it cleared the legacy file's rows before; the chronicle
(the PRD's FR-4 payload) is unaffected.

## 6. Guards that enumerate project tables

* `runtime/storage/daq-connection.js`: `PROJECT_TABLES` gains `alarmstate`, `alarmchronicle`,
  `alarmmeta` (lower-cased), so a DAQ table can never be named over them on the project's
  connection (spec 005 FR-6).
* PostgreSQL `PROJECT_TABLE_NAMES` (§2) — a reader login granted on the alarm tables is unsafe
  for Repeater queries, like the other project tables.

## 7. `server/scripts/migrate-storage.js` (SQLite → PostgreSQL tool)

Its own SQL, one target transaction, projects remapped by name today — the alarm tables join it:

* `migrate`: run `schema.sql` (now containing the alarm DDL) as today; the not-empty refusal and
  `--force` emptying include `alarmstate`/`alarmchronicle` counts and deletes; after the
  key/value copy, when the source has the tables, copy per project (state by `rowid`, chronicle
  by `sn` with explicit `sn` inserts + `setval` afterwards) through the same `ids[name]` mapping,
  and copy the `alarmmeta` row when present (so a server started on the target with an old
  `alarms.fuxap.db` beside it does not re-copy). Counts are logged (`alarmstate: N rows`, …) and
  included in the summary.
* `verify`/`--verify-only`: additionally compare, per project, alarmstate row count and the
  `nametype`-ordered rows, chronicle count and the `(ontime, sn)`-ordered rows, and the marker.
* A pre-007 source file without the alarm tables: skipped and logged, as for missing key/value
  tables.

## 8. Flows

**Startup (processing server):** `runtime.start` → `startProcessing` → alarms `INIT` →
adapter `init` → facade ready (active project resolved) → marker check → legacy copy once →
manager logs `alarms.alarmstorage-init-successful!` → `LOAD` reads definitions (project store)
and state rows (alarm tables) → `IDLE` evaluates and writes through the backend's connection.
Standby servers never start the manager: no writes, no legacy copy; the takeover active server
performs it (marker makes concurrent attempts converge, §4).

**Live storage switch:** `runSwitch` → `switchTo` (§3; alarm tables move with the project,
re-keyed by name) → settings persisted → `restart(true)` → §5 note on state clearing.

**Project switch in one store:** `switchTo` same-store branch re-inits the backend with the new
active project; alarm reads/writes follow automatically (backend-scoped `pid`). Copy-to-new
carries state only; `use` shows that project's own stored rows.

## 9. Tests

Migration of the suites that init `alarmstorage` directly (all pass only `{ workDir }` today —
the adapter's `_ensureStore` initialises the SQLite facade in that directory; `close()` resets it
for the next suite):

| Suite | Change |
|---|---|
| `test/storage/storage-insert-select.test.js` (alarms describe) | unchanged usage; rewrite "migrates old chronicle schema" as a legacy-copy test: write the old-schema `alarms.fuxap.db` (no `value` column) **before** the first init, expect state+chronicle copied (`value` NULL), then writes work. The old test deleted `alarms.fuxap.db` after init — under the new model that file is the legacy input and must exist *before* init |
| `test/alarms/alarmHistory.test.js`, `alarmStatusAuthorization.test.js`, `test/authorization/nodeRedAlarmHistoryTimestamps.test.js` | unchanged (init/`close()` patterns already match the adapter lifecycle; `await` the floating `storage.close()` in the Node-RED suite) |
| `test/alarms/alarmAckPermissions.test.js` | unchanged (manager `INIT` drives adapter init; the exact `alarms.alarmstorage-init-successful!` log line is kept) |

New coverage:

* `test/storage/projectStorageContract.test.js`: an "alarm tables" contract section run on both
  backend fixtures (PostgreSQL gated by `FUXA_TEST_PG` as today) through the facade: state/history
  round-trip, chronicle upsert-by-activation (no duplicate rows), `toremove` deletes state only,
  history range filter, `clearAlarms` state-only vs all, retention delete, per-project isolation
  (two pids), marker set/get, legacy import (empty target copies, non-empty target refuses),
  `exportAlarmTables`/`importAlarmTables` round-trip with re-keying, delete-project cleanup.
* `test/alarms/alarmLegacyCopy.test.js`: copy-once lifecycle on SQLite — copy happens with rows
  and marker; clear history + re-init does not re-copy; a corrupt legacy file logs, starts empty,
  leaves the marker unset and succeeds on the next init after the file is fixed; a legacy file
  appearing after the marker was set (no-file upgrade) is not copied.
* Switch coverage in the existing switch suites (`projectStorageSwitch.test.js`,
  `projectsMulti.test.js` patterns): SQLite→PostgreSQL switch carries state+chronicle+marker
  (PostgreSQL-gated cases), same-store copy-to-new-project carries state with empty chronicle,
  `use` keeps the target project's own rows.
* Harness audit before implementation: `grep` the suites for `runtime/index.js` loaders that do
  **not** stub `./alarms` (only `test/helpers/live-runtime.js` stubs it today) and confirm each
  either sets `settings.workDir` or never starts processing — the adapter must never introduce a
  *new* failure mode there (today those paths already fail `alarmstorage.init` and the manager
  retries). Proxyquire dependency maps gain no new entries: `alarmstorage`'s new require is
  nested below `./alarms`, loaded for real; suites stubbing `./alarms` are unaffected.

Run gates: server suite on Node 22 (`cd server && npm test`, baseline ≈1585 passing), plus the
PostgreSQL-gated suites with `FUXA_TEST_PG` set and `test/compose.postgres.yml` up. No client
changes, so the client suites are not part of the gate.

## 10. Docs and settings text (implementation phase)

* `docs/storage-schema.md`: alarm state/history move from the "separate stores" sentence into
  the single-store schema — new tables in the SQLite/PostgreSQL listings, the marker, and the
  note that they are not key/value sections and not copied by project JSON export.
* `server/runtime/project/storage/interface.md`: the alarm-methods contract (§2).
* `docs/Settings.md` (project storage section) and `server/settings.default.js` comment
  ("The users, alarm history and DAQ databases are not moved by this setting" → alarm history
  removed from that list). No new setting, **no settings version bump**.
* `CHANGELOG.md` Unreleased → Added. `docs/HowTo-setup-Alarms.md` gains one storage paragraph.

No configuration, client, REST or socket changes.
