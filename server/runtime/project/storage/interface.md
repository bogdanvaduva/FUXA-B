# Project storage backend contract (single-store model)

`server/runtime/project/prjstorage.js` is the only module the rest of the server uses.
It selects a backend with `storage/index.js` (`getStorage(settings)`, from
`settings.storage.type`, default `'sqlite'`) on `init()` and forwards every call to it.

## Single-store model

ALL projects live in one store (one SQLite file `project.fuxap.db`, or one PostgreSQL
schema). A `projects` table lists the projects and every scoped table has a
`project_id` column referencing `projects(id)`. `settings.storage.project` selects the
active project by name (`''` = default project); all reads and writes are filtered by the
active project's `project_id`.

A backend is a module (a singleton) that exports the members below with exactly the
behavior described. The behavior is the behavior of the original SQLite `prjstorage.js`;
a backend must not add or change semantics.

The schema is documented in [`docs/storage-schema.md`](../../../../docs/storage-schema.md).

## Types

```
TableType = {
    GENERAL: 'general', DEVICES: 'devices', VIEWS: 'views', DEVICESSECURITY: 'devicesSecurity',
    TEXTS: 'texts', ALARMS: 'alarms', RECIPES: 'recipes', NOTIFICATIONS: 'notifications',
    SCRIPTS: 'scripts', REPORTS: 'reports', LOCATIONS: 'locations', ARMARKERS: 'arMarkers'
}
Section = { table: TableType value, name: string, value: any }   // value is JSON.stringify'd
Row     = { name: string, value: string | null, project_id?: number }
                                                      // project_id included on exportTables
```

Every scoped table is a key/value store scoped to a project: `name` is the key within the
project, `value` is the JSON text of the object. A `table` that is not one of the
`TableType` values is an error (the table name is never taken from outside the whitelist).

## Methods

All methods return Promises, except `close()`.

| Method | Resolves | Rejects | Notes |
|--------|----------|---------|-------|
| `init(settings, logger)` | `true` if the store already existed, `false` if it was created now | after `logger.error`, if the store cannot be opened or the tables cannot be created: SQLite without a value; PostgreSQL with an `Error` whose message names the connection (never the password) and `settings.storage.postgres`. An unknown `settings.storage.type` rejects with an `Error` from the factory. | Creates the `projects` table and all scoped tables (with `project_id`). Ensures the default project exists. Resolves the active project from `settings.storage.project`. The caller writes the defaults (`setDefault`) when it resolves `false`. |
| `close()` | - (returns nothing) | - | Releases the connection, without waiting. Does nothing before the first `init`. Call it once per `init`. |
| `setDefault()` | nothing | with the error of `setSections` (`undefined`) | Writes `general.version = '1.00'` and the `devices.server` FUXA server device for the active project. |
| `setSection(section)` | nothing | without a value (after `logger.error`) | Insert or replace the row `section.name` of `section.table` with `JSON.stringify(section.value)`, for the active project. Invalid table: rejects without a value. |
| `setSections(sections)` | nothing | without a value (after `logger.error`) | Like `setSection` for each item, all in one transaction: if one fails nothing is written. An empty list resolves. |
| `getSection(table, name?)` | `Row[]` | with the `Error` (invalid table or database error) | All the rows of the table for the active project when `name` is falsy (`undefined`, `null`, `''`), else the rows (0 or 1) with that name. Rows are in the order of their last write (oldest first). `value` is the stored text, never parsed. |
| `deleteSection(section)` | nothing | with the `Error` (invalid table or database error) | Deletes the row `section.name` of `section.table` for the active project. A missing row is not an error. |
| `clearProject(pid?)` | nothing | with the error (nothing changed on PostgreSQL) | Deletes the rows of every table **except `devicesSecurity`** of the project `pid` (default the active one), before a project save. PostgreSQL: one transaction, notifies the other instances. |
| `TableType` | - | - | The table constants above (property, not a method). |
| `exportTables()` | `{ <table>: Row[] }` for every table, in read order | with the error | Exports ALL projects' data (rows include `project_id`). Used to copy the store to another backend. |
| `exportProject()` | `{ <table>: Row[] }` for the active project, in read order | with the error | Exports only the active project's data (rows without `project_id`). Used to copy a project to another project within the same store. |
| `importTables(data, { backup })` | `{ backup, rows }` | with the error (nothing changed) | Replaces **all** the tables (including `devicesSecurity`) with `data` in one transaction. The exported rows include `project_id`. With `backup` and a non-empty store, first saves the content: SQLite `project.fuxap.backup-<yyyyMMddHHmmss>.db`, PostgreSQL schema `prjstorage_backup_<yyyyMMddHHmmss>`. |
| `importProject(data)` | - | with the error (nothing changed) | Replaces the active project's rows in every table with `data` in one transaction. `data` is `exportProject()` output (rows without `project_id`). |
| `describe(settings)` | - | - | Returns the store description without password (`{ type: 'sqlite', file, project }` / `{ type: 'postgres', host, port, database, user, schema, project }`). |
| `testConnection(settings)` (optional) | `{ project: { views, devices } }` of the project `settings.storage.project`, or `{ project: null }` | with the error | Checks a connection without changing the backend (PostgreSQL); counts only the rows of that project. |
| `listProjects(settings)` | `[{ name, title, store, active }]` | with the error | Lists all projects from the `projects` table, the default project first, then by name. `name` is `''` for the default project. `active` marks the project selected by `settings.storage.project`. |

### Per-request project scope

`getSection`, `setSection`, `setSections`, `deleteSection`, `setDefault`, `clearProject`
take an optional trailing `project_id` (`pid`) that overrides the active project for that
call. `getProjectId(name)` resolves a project name to its numeric id. The API
(`/api/project`, `/api/project/view/:id`, `/api/projectData`) uses
`?projectId=` / `:projectId` (name or numeric id) to read/write a project without changing
the active one; a missing value falls back to the active project. `prjstorage` and
`runtime/project/index.js` forward the resolved id down to the backend. The API resolves the
id and the permission through `runtime.project` (never its own `prjstorage` instance). A write
to a project that is not the active one changes only the store: the running project and the
runtime (devices, alarms, scripts) are not touched.

### Alarm tables (spec 007)

Alarm **definitions** are the `alarms` key/value table above. The alarm **state** and
**history** are operational rows in dedicated tables — `alarmstate`, `alarmchronicle` and the
store-wide `alarmmeta` (names in `AlarmTableType`, tables.js) — deliberately **not** in
`TableType`: `clearProject` never deletes them and `exportTables`/`exportProject` do not include
them. They are created (`IF NOT EXISTS`) on every init in both backends. Rows use the legacy
column names (`nametype`, `type`, `status`, `ontime`, `offtime`, `acktime`, `text`, `grp`,
`userack`, `value`, `sn`); epoch-ms times are numbers on both backends.

| Method | Resolves | Notes |
|--------|----------|-------|
| `getAlarmState(pid?)` | state rows `{ nametype, type, status, ontime, offtime, acktime }` | of the project `pid` (default the active one), ordered by `nametype`. |
| `setAlarmRows(rows, pid?)` | nothing (rejects with the error, nothing written) | One transaction. Each write row (state fields + `text`, `grp`, `userack`, `value`, optional `toremove`) upserts the state row and the chronicle row keyed by `(project_id, nametype, ontime)` — update first, insert when no row matched, so on → off → ack stay one history entry and a `null` `ontime` always inserts. With `toremove` the state row is deleted after the chronicle upsert (the history row remains). |
| `getAlarmHistory(from, to, pid?)` | chronicle rows `{ sn, nametype, ... }` | `ontime BETWEEN from AND to`, newest first. |
| `clearAlarms(all, pid?)` | nothing | Deletes the project's state rows, and its chronicle rows too when `all` is true. One transaction. |
| `clearAlarmsHistoryBefore(before, pid?)` | nothing | Deletes the project's chronicle rows with `ontime < before` (retention cleanup). |
| `removeAlarmState(nametype, pid?)` | nothing | Deletes one state row; the history is kept. |
| `getAlarmMarker()` / `setAlarmMarker()` | `string \| null` / nothing | The `alarmmeta` row `legacyCopied` (store-wide): whether the old `alarms.fuxap.db` was already copied (spec 007 FR-3). Set writes the current ISO time. |
| `importLegacyAlarms(stateRows, chronicleRows, pid?)` | `{ copied, state, chronicle }` | One transaction; inserts nothing and resolves `copied: false` when the project already has any state or chronicle row. Otherwise inserts all rows preserving `sn` (PostgreSQL sequences are reset). |
| `exportAlarmTables()` | `{ projects, state, chronicle, marker }` | All projects; rows include `project_id` (state additionally ordered by `nametype`, chronicle by `sn`). `projects` is `[{ id, name }]` so the import can re-key by name. |
| `importAlarmTables(data)` | nothing (rejects with the error) | Replace-all: resolves/creates the target projects **by name** (a missing project gets its source id when free, else a fresh id), deletes every alarm row, inserts with mapped ids preserving `sn`, replaces the marker. PostgreSQL sequences of `projects` and `alarmchronicle` are reset. |
| `exportAlarmProject(pid?, { history })` | `{ state, chronicle }` | One project (default active); `chronicle` is `[]` unless `history` is true. Used by the copy-to-a-new-project switch (state only, empty history). |
| `importAlarmProject(data, pid?)` | nothing (rejects with the error) | Replaces the target project's state rows; replaces its chronicle rows (fresh `sn`) when `data.chronicle` is an array — an empty array clears the history — and leaves them untouched when it is missing. |

Alarm methods never send the PostgreSQL `fuxa_project` NOTIFY: they are operational rows
written only by the processing server, so other instances must not reload the project for them.

### Element visibility function or view (spec 008, 013, 017)

`evalElementVisibility(bindings, identity, projectName, viewId)` decides the visibility of the
view elements bound to a database function, view or table (`GaugeSettings.visibility.fn`) for one
signed-in user and resolves `{ evaluated, visibility, notEvaluated? }`:

- `bindings`: `[{ id, fn }]` derived server-side from the stored view items (never from the client).
- `identity`: `{ username, groups, roles }` from the authenticated session (server-derived).
- Names must be optionally schema-qualified identifiers (`^[A-Za-z_][A-Za-z0-9_]*$` per part).
  Each distinct name is decided on its own; a failing name hides only its own elements (`false`)
  and is logged. Rule rows (views, tables, the SQLite default table) are decided by
  `runtime/project/visibility-rules.js`: administrators (`groups` -1) see all, otherwise a
  matching grant and no matching deny; `username`/`role` `''` mean any; the optional `groups`
  column must share a bit with the user's groups (`0`/empty = any).
- PostgreSQL: `evaluated: true`. Per name, inside a SAVEPOINT of one read-only transaction with a
  5 s statement timeout: a function with the name (exact case, quoted) is called as
  `fn($1::text, $2::int, $3::text[], $4::text, $5::text, element)` over `unnest(element ids)` (a
  `NULL` result counts as `false`); otherwise a table or view found by `to_regclass` is read as
  rule rows (`WHERE project = $1 AND view_id = $2 AND element_id = ANY($3)`); otherwise the name
  fails. When **every** name fails the promise rejects with the first error (the API answers
  `{ evaluated: true, visibility: {} }`, fail closed). Never answers `notEvaluated`.
- SQLite: the default name `fuxa_element_visible` (any schema) reads the table
  `fuxa_element_visibility` (missing table: hidden). Any other `name` or `main.name` is looked up
  in `sqlite_master` (tables and views, case ignored) and read as rule rows. An invalid name or a
  failing read hides its elements. A name that is neither (or carries another schema) is listed in
  `notEvaluated`, and the client applies the static Hide flag; a warning is logged once per name.
  When no name could be evaluated at all the answer is `{ evaluated: false, visibility: {} }`.
  Per-name failures never reject on SQLite.

### Plugin list (spec 018)

Store-wide tables `plugins` (`name` PK, `version`, `value` JSON `{ group, type, module, custom }`,
`updated`) and `storemeta` (`name` PK, `value`), without `project_id` and outside `TableType`:
project save, clear, export and import never touch them. Both backends:

- `getPluginList()` → `{ recorded, entries }`: `recorded` is true once `storemeta` has
  `plugins.recorded`; entries sorted by name (`storage/plugin-entries.js` maps rows).
- `setPluginEntry(entry)` upserts; `removePluginEntry(name)` deletes (missing name is fine).
- `seedPluginList(entries)`: in one transaction, the marker and the entries not yet listed;
  resolves `false` without writing when the marker exists (PostgreSQL: `INSERT … ON CONFLICT DO
  NOTHING RETURNING` on the marker, so concurrent servers seed once).

The facade adds `pluginStore()` (the four functions for `runtime/plugins`) and `storeKey()`
(type and connection of the open store, without the project). A copy of the project to another
store (`switchTo` with copy, the copy at start, the first copy of `project.fuxap.db`) adds the
source's entries the target lacks (ADR-004 of spec 018).

### Per-user project permissions

The `projects` table has a `permission` column: `null` means everyone, otherwise
`{ groups: <bitmask number>, roles: <string[]> }`. `getProjectPermission(name)` and
`setProjectPermission(name, permission)` read/write it. `GET /api/projects` filters the
list by the caller's permission; `?projectId=` requests (item 2) are refused with 403
when the caller cannot access that project. Admins always pass. Setting a permission is
admin-only (`PUT /api/projects/:name/permission`).

### Switching the project

`prjstorage.switchTo(settings)` changes the active project:

- Same store, different project: just re-init the backend with the new `settings.storage.project`. No data is copied.
- Same store, `options.copy` or no options: copies the current project's data to the target project (creating it if needed, refusing if it already has data).
- Same store, `options.use`: switches to the target project, refusing if it has no data.
- Same store, `options.empty`: creates a new empty project with `setDefault()` and `options.title`, refusing if it already has data.
- Different backend (SQLite <-> PostgreSQL): exports all projects' data (`exportTables`) and imports into the target (`importTables` with backup); on error the current backend is kept.

`<workDir>/prjstorage.json` records the store and the active project: when `init` finds a
different `settings.storage.type` (settings edited by hand) it copies the project from that store
first, and keeps using it if the copy fails.

### PostgreSQL only (optional members)

Called only when the backend exports them (`prjstorage` checks):

- `listen(callback)`: `callback({ tables, reconnected })` when another FUXA instance writes to the
  same schema (`LISTEN fuxa_project`, own connection, reconnects every 5 s); `null` stops. Every write
  (`setSection(s)`, `deleteSection`, `clearProject`, `importProject`...) sends
  `NOTIFY fuxa_project` with `{ origin, schema, tables, projects }` (`importTables` without `projects`). `isChangeForProject(change, pid)`
  filters by project id (a change without `projects`, from an older version, concerns every project).
  The runtime applies the change with `project/external-change.js` (reload the project, update
  only the changed devices and managers); `reconnected: true` (changes may be lost) restarts it.
- `queryAsReader(sql, tables, options?)`: the Repeater **FUXA Project DB (PostgreSQL)** query with the
  `storage.postgres.reader` login, read-only transaction, one statement, `statementTimeout`. `options`
  (spec 028, a chart load): `params` bound to `$1…$n` and `timeoutMs` (the smaller of it and `statementTimeout`;
  a stopped query rejects with `code: 'timeout'`).
- `isUnsafeReader(connection)`: `true` if a login is superuser, has a dangerous predefined role or
  can read a project table; used by `queryAsReader` and by the PostgreSQL DAQ storage query.

### Write semantics

- Insert or replace: writing an existing `name` replaces its value and the row moves to
  the end of the read order.
- `devices` has the legacy columns `connection`, `cntid`, `cntpwd`; a write resets them to
  `NULL`.
- `value` is `JSON.stringify(section.value)`; `undefined` is stored as `NULL`
  (read back as `value: null`).
- The stored text is returned byte for byte: key order and formatting are preserved.

### Error logging

`setSection` and `setSections` log with `logger.error('prjstorage.set failed! ...')`
and reject without a value; `getSection` and
`deleteSection` reject with the error and do not log. Callers in `project/index.js`
log with their own messages.

## Backends

| `settings.storage.type` | Module | Store |
|-------------------------|--------|-------|
| `'sqlite'` (default) | `storage/sqlite` | `<workDir>/project.fuxap.db` (all projects) |
| `'postgres'` | `storage/postgres` | the schema in `settings.storage.postgres.schema` (all projects) |

## Adding a backend

1. Create `storage/<type>/index.js` exporting the members above.
2. Add the `case` in `storage/index.js`.
3. Add `<type>` to the backend list of `test/storage/projectStorageContract.test.js`:
   the same contract tests must pass.
