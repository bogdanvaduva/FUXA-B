# Project storage schema (single-store model)

The project configuration (views, devices, scripts, alarms, ...) is stored by the
project storage backend selected with `settings.storage.type`
(see [Settings](Settings.md) and [Project storage migration](storage-migration.md)).

The users (`users.fuxap.db`), alarm history (`alarms.fuxap.db`), API keys, recipes,
scheduler and DAQ databases are separate stores and are not part of the project storage.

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
| `devices` | `DEVICES` | device id (`server` for the FUXA server device) | device | yes | yes |
| `devicesSecurity` | `DEVICESSECURITY` | device id | device security (credentials) | yes | **no** |
| `texts` | `TEXTS` | text name | text | yes | yes |
| `alarms` | `ALARMS` | alarm name | alarm definition | yes | yes |
| `recipes` | `RECIPES` | recipe id | recipe | yes | yes |
| `notifications` | `NOTIFICATIONS` | notification id | notification | yes | yes |
| `scripts` | `SCRIPTS` | script id | script | yes | yes |
| `reports` | `REPORTS` | report id | report | yes | yes |
| `locations` | `LOCATIONS` | location id | map location | yes | yes |
| `arMarkers` | `ARMARKERS` | marker id | AR marker | yes | yes |

The primary key of every scoped table is `(name, project_id)`: the same `name` can exist
in different projects. There are indexes on `project_id` of every scoped table.

Every table is a key/value store: `name` is the key, `value` is the JSON text of the
object (`JSON.stringify` on write, the caller does `JSON.parse` on read).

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

See [`server/runtime/project/storage/postgres/schema.sql`](../server/runtime/project/storage/postgres/schema.sql).
The same tables and columns, plus a `seq` column that reproduces the SQLite insertion order:

| SQLite | PostgreSQL | Why |
|--------|------------|-----|
| `name TEXT PRIMARY KEY` | `name TEXT, project_id INTEGER, PRIMARY KEY (name, project_id)` | scoped to a project |
| implicit `rowid` | `seq BIGINT` from one shared sequence, renewed on every write, `ORDER BY seq` on read | same insertion order |

| `projects` table | `id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL, title TEXT` |
| `value TEXT` | `value JSON` | `json` keeps the text exactly as written (key order, spacing) and checks that it is valid JSON. `jsonb` is not used because it reorders the object keys, which would change the order of the loaded objects. |
| `devicesSecurity`, `arMarkers` | `devicessecurity`, `armarkers` | unquoted PostgreSQL identifiers are lower case; the backend uses them unquoted, so the names are the same in the code |
