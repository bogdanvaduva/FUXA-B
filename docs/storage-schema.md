# Project storage schema (single-store model)

The project configuration (views, devices, scripts, alarms, ...) is stored by the
project storage backend selected with `settings.storage.type`
(see [Settings](Settings.md) and [Project storage migration](storage-migration.md)).

The users (`users.fuxap.db`), API keys, recipes, scheduler and DAQ databases are separate
stores and are not part of the project storage. The alarm **state and history** are part of
the project storage (see [Alarm state and history](#alarm-state-and-history) below).

### Per-project DAQ history

DAQ history is isolated per project. With the SQLite DAQ store the history files are
prefixed with the active project (`daq-data_p_<name>_<device>_<time>.db` and
`daq-map_p_<name>_<device>.db`); the default project keeps the historic unprefixed names.
With the PostgreSQL DAQ store each project writes to its own history table in the configured
schema: `<table>_p_<name>` for a named project and `<table>` for the default project.
`<table>` is `settings.daqstore.tableName` (default `data`); the table name must be a valid SQL
identifier and changing it does not move existing history. The other backends (InfluxDB, TDengine,
QuestDB) key history by the tag UUID, so there is no cross-project collision.

### Per-device DAQ table

A device can define its own table for where its data are saved with `device.daqSettings.tableName`
(Device properties → *DAQ table*). The device's tag values are written to (and read back from) that
table. If a device has no table defined, it uses the app-level DAQ table
(`settings.daqstore.tableName`, otherwise the backend default `data` for SQLite/PostgreSQL, `meters`
for QuestDB/TDengine). Table names must be valid SQL identifiers; invalid names are ignored. On
PostgreSQL the per-project `_p_<name>` suffix applies on top of the device table, and
per-device tables are created automatically. Supported by the table-based DAQ stores
(SQLite, PostgreSQL, QuestDB, TDengine); InfluxDB keys history by tag UUID.

## Single-store model

ALL projects live in one store: one SQLite file `project.fuxap.db` (default) or one
PostgreSQL schema (`settings.storage.postgres.schema`, default `public`). A `projects`
table lists every project; every scoped table has a `project_id` column referencing
`projects(id)`. `settings.storage.project` selects the active project by name.

## Tables

| Table | `TableType` | Key within project | Value | `project_id` | Removed by `clearProject` (project save) |
|-------|-------------|-------------------|-------|-------------|:---------------------:|
| `projects` | — | `id` (auto), `name` unique | `title` | — | no |
| `general` | `GENERAL` | project property (`version`, `layout`, ...) | property value | yes | yes |
| `views` | `VIEWS` | view id | view | yes | yes |
| `devices` | `DEVICES` | device id (`server` for the bSCADA server device) | device | yes | yes |
| `devicesSecurity` | `DEVICESSECURITY` | device id | device security (credentials) | yes | **no** |
| `texts` | `TEXTS` | text name | text | yes | yes |
| `alarms` | `ALARMS` | alarm name | alarm definition | yes | yes |
| `alarmstate` | — | `nametype` (with `project_id`) | current state of one alarm (`type`, `status`, `ontime`/`offtime`/`acktime`) | yes | **no** |
| `alarmchronicle` | — | `sn` (auto) | one history row per alarm activation (`nametype`, `type`, `status`, `text`, `grp`, times, `userack`, `value`) | yes | **no** |
| `alarmmeta` | — | `legacyCopied` (store-wide) | marker that the old `alarms.fuxap.db` file was copied into this store | — | **no** |
| `schedulerstate` | — | `id` (with `project_id`) | one scheduler: `data` (JSON), `last_run` (JSON run guard), `created_at`, `updated_at` | yes | **no** |
| `recipes` | `RECIPES` | recipe id | recipe | yes | yes |
| `notifications` | `NOTIFICATIONS` | notification id | notification | yes | yes |
| `scripts` | `SCRIPTS` | script id | script | yes | yes |
| `reports` | `REPORTS` | report id | report | yes | yes |
| `locations` | `LOCATIONS` | location id | map location | yes | yes |
| `arMarkers` | `ARMARKERS` | marker id | AR marker | yes | yes |

The primary key of every scoped table is `(name, project_id)`: the same `name` can exist
in different projects. There are indexes on `project_id` of every scoped table.

Every `TableType` table is a key/value store: `name` is the key, `value` is the JSON text of the
object (`JSON.stringify` on write, the caller does `JSON.parse` on read).

### Alarm state and history

The `alarmstate`/`alarmchronicle`/`alarmmeta` tables are operational rows, **not** key/value
sections: a project save (`clearProject`) never deletes them, and they are not part of the
key/value export of a project (the project JSON/file export contains only the definitions
above). Both backends create them on every init (`IF NOT EXISTS`); the PostgreSQL definitions
are in `schema.sql` too. They belong to their project: switching the project shows that
project's own state and history, deleting a project deletes its alarm rows, and clearing the
state/history or the retention cleanup only touches the running project's rows.

A storage switch (SQLite ↔ PostgreSQL, live in **Settings → Project storage** or at start)
carries the alarm state and history with the project, like the definitions; the migration
tool (`npm run migrate-storage`) copies them too. Copying a project to a **new project name**
in the same store carries the current state but starts with an empty history.

On the first start after updating from a version that kept alarms in a local file, an existing
`alarms.fuxap.db` is copied once into this store under the project that is running at that
start; the old file is left untouched and is never read again (the `alarmmeta.legacyCopied`
marker records the copy, so a cleared history stays cleared). No separate alarm file is
created any more. The reports/scripts SQL node **FUXA App DB** reads the tables `alarms`
(state) and `chronicle` (history) of the running project from this store. They are copied
into the query's in-memory database only when the query names them, so queries of devices,
recipes or scheduler do not read the alarm history.

### Schedulers

`schedulerstate` (spec 021, ADR-009) holds the schedulers of each project: `id` and `project_id`
are the primary key, `data` is the scheduler JSON, `last_run` (JSON `{ "<event>": <slot time ms> }`)
is the run guard used when another server takes the schedulers over. Like the alarm tables it is
outside the key/value tables: a project save never deletes it, a project delete removes the
project's rows, a copy to a new project name carries the schedulers (without `last_run`), and a
storage switch or `npm run migrate-storage` carries them with the alarm tables.

On the first start after updating from a version that kept the schedulers in the local file
`<workDir>/scheduler.db`, its rows are copied once under the project that is running at that
start. The marker `scheduler-copied` in `storemeta` records the copy (a scheduler deleted later
stays deleted, a file that appears later is not copied); the old file is left untouched and is
not read again. A failed copy is logged and tried again at the next start.

### Plugin list

`plugins` (`name` primary key, `version`, `value` JSON `{ group, type, module, custom }`,
`updated`) and `storemeta` (`name` primary key, `value`) are **store-wide**: they have no
`project_id` and are outside the key/value tables, so a project save, clear, export or import never
touches them. `plugins` lists the plugins installed through Settings → Plugins; `storemeta` holds
`plugins.recorded` once the list has been filled. Every server on the store installs the
listed plugins it is missing at start, and while it runs when another server changes the list
(PostgreSQL `NOTIFY fuxa_project` with `plugins: true`). A gateway gets the plugins of its devices
from the main server, and can have its own local list (spec 020, not in the store). A project copy to another storage adds the source's entries
the target lacks. See [Plugins and the project store](Settings.md#plugins-and-the-project-store).

## SQLite (`<workDir>/project.fuxap.db`, default `_appdata/project.fuxap.db`)

```sql
CREATE TABLE if not exists projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, title TEXT);
CREATE TABLE if not exists general (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists views (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists devices (name TEXT, project_id INTEGER NOT NULL, value TEXT, connection TEXT, cntid TEXT, cntpwd TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists devicesSecurity (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists texts (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists alarms (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists recipes (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists notifications (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists scripts (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists reports (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists locations (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists arMarkers (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE if not exists alarmstate (nametype TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), type TEXT, status TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, PRIMARY KEY (nametype, project_id));
CREATE TABLE if not exists alarmchronicle (sn INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id), nametype TEXT, type TEXT, status TEXT, text TEXT, grp TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, userack TEXT, value TEXT);
CREATE TABLE if not exists alarmmeta (name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE if not exists plugins (name TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT, updated TEXT);
CREATE TABLE if not exists storemeta (name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE if not exists schedulerstate (id TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), data TEXT, last_run TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY (project_id, id));
CREATE INDEX if not exists idx_alarmstate_project_id ON alarmstate(project_id);
CREATE INDEX if not exists idx_alarmchronicle_project_ontime ON alarmchronicle(project_id, ontime);
CREATE INDEX if not exists idx_alarmchronicle_project_nametype_ontime ON alarmchronicle(project_id, nametype, ontime);
```

Notes:

- Existing databases created before the single-store model are migrated on first start:
  the `project_id` column is added to every scoped table and all existing rows are assigned
  to the default project.
- `devices.connection`, `devices.cntid` and `devices.cntpwd` are legacy columns: no code
  writes them, and `INSERT OR REPLACE` resets them to `NULL` on every save.
- Writes use `INSERT OR REPLACE`, which deletes and re-inserts the row: a saved row moves
  to the end of the table. A read without `ORDER BY` returns the rows in insertion order.

## PostgreSQL

See [`server/runtime/project/storage/postgres/schema.sql`](https://github.com/bogdanvaduva/bSCADA/blob/master/server/runtime/project/storage/postgres/schema.sql).
The same tables and columns — including `alarmstate`, `alarmchronicle` (times `BIGINT`, `sn`
`BIGSERIAL`), `alarmmeta` and `schedulerstate`, which are also created on every init so older schemas gain them —
plus a `seq` column that reproduces the SQLite insertion order on the key/value tables:

| SQLite | PostgreSQL | Why |
|--------|------------|-----|
| `name TEXT PRIMARY KEY` | `name TEXT, project_id INTEGER, PRIMARY KEY (name, project_id)` | scoped to a project |
| implicit `rowid` | `seq BIGINT` from one shared sequence, renewed on every write, `ORDER BY seq` on read | same insertion order |

| `projects` table | `id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL, title TEXT` |
| `value TEXT` | `value JSON` | `json` keeps the text exactly as written (key order, spacing) and checks that it is valid JSON. `jsonb` is not used because it reorders the object keys, which would change the order of the loaded objects. |
| `devicesSecurity`, `arMarkers` | `devicessecurity`, `armarkers` | unquoted PostgreSQL identifiers are lower case; the backend uses them unquoted, so the names are the same in the code |

## Element visibility function or view

A view element can bind its visibility to a user-defined PostgreSQL function stored in this
database/schema, or to a view or table of rule rows on either store (see
[Settings](Settings.md#element-visibility-by-database-function-or-view)). The function or view
is an external object: bSCADA never creates, alters or migrates it. At view load the server calls it
read-only, with the signed-in user's identity, and applies the returned booleans. No bSCADA table is
involved beyond the binding stored in the view items JSON (`visibility.fn`). [Settings](Settings.md#element-visibility-by-database-function-or-view)
includes a ready-to-install, table-driven default function (`fuxa_element_visible` backed by a
`fuxa_element_visibility` grant table) for integrators who do not want to encode the rules in SQL.
On SQLite the same default contract is evaluated by the backend from the same-named table
(spec 013); custom functions remain PostgreSQL-only. A view or table bound by name (spec 017) is
read only, filtered by project, view and element ids, and must provide the columns `project`,
`view_id`, `element_id`, `username`, `role`, `visible` and optionally `groups` (bitmask); the default
table `fuxa_element_visibility` may carry the same optional `groups` column.
