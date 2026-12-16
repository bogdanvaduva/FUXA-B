# Project storage: SQLite or PostgreSQL

The project (views, devices, scripts, alarms, texts, recipes, notifications, reports,
locations, AR markers and the general settings) is stored by default in the SQLite file
`server/_appdata/project.fuxap.db`. It can be stored in a PostgreSQL database instead.

The users and roles go with the project storage: with SQLite they are in `server/_appdata/users.fuxap.db`, with
PostgreSQL in the tables `users` and `roles` of the storage schema (see [Users after a switch](#users-after-a-switch)).
The alarm history, the API keys, the recipes runtime data, the scheduler and the DAQ values keep their own stores
(the DAQ values can be saved in PostgreSQL with the separate **DAQ storage** setting, also on the project's own
connection: see [Settings](Settings.md#daq-storage-on-the-projects-connection)).

## 1. Prepare the database

Create a database and a user that can create tables in it, for example:

```sql
CREATE USER fuxa WITH PASSWORD 'change-me';
CREATE DATABASE fuxa OWNER fuxa;
```

bSCADA creates its tables (`schema.sql`, `CREATE TABLE IF NOT EXISTS`) on every start.
With the `schema` option the tables are created in that schema (created if missing),
so the project can share a database with other applications.

## 2. Switch from the editor (recommended)

Editor Setup rail → **System > Settings** → **Project storage** (the bottom of the Setup panel shows the
storage in use):

![](images/setup-settings.png)

![](images/project-storage.png)

1. **In use** shows the storage of the current project.
2. Select **PostgreSQL** (or **SQLite** to go back), fill the connection (host, port, database, schema,
   user, password, SSL) and press **Test connection**.
3. Press **Switch and copy project** and confirm (or **Use project in storage** to open the project that
   is already there, see [below](#connect-a-new-bscada-to-a-project-already-in-postgresql)).

bSCADA copies the whole project (views, devices, device security, scripts, alarms, ...) to the selected
storage in one transaction, then uses it and reloads the project. Every connected browser shows the project
of the new storage at once, also the editor, without pressing F5. If the copy fails nothing changes.
If the selected storage already contains a project, its content is saved first:

| Target | Backup |
|--------|--------|
| SQLite | `_appdata/project.fuxap.backup-<yyyyMMddHHmmss>.db` |
| PostgreSQL | schema `prjstorage_backup_<yyyyMMddHHmmss>` in the same database |

The storage settings are saved in `_appdata/mysettings.json` (they override the `storage` block of
`settings.js`). The password is never sent back to the browser: leave it empty to keep the saved one.
Switching copies only between SQLite and PostgreSQL; to move to another PostgreSQL server switch to
SQLite first, then to the new server.

### Connect a new bSCADA to a project already in PostgreSQL

A new installation starts on SQLite with an empty project. **Switch and copy project** would copy that
empty project over the one in PostgreSQL (the stored one is only kept as `prjstorage_backup_<time>`).
To open the project saved in PostgreSQL (for example by another bSCADA) instead:

1. Fill the same connection as the other bSCADA (database **and schema**) and press **Test connection**:
   it shows *Project found: N views, M devices* (the rows of the selected project only), or *No project in
   this database/schema yet* (wrong database or schema).
2. Press **Use project in storage** and confirm. Nothing is copied, the SQLite project stays in
   `project.fuxap.db`. With an empty database/schema the switch is refused.

On a new installation that never started, setting `storage.type: 'postgres'` (with the schema) in
`settings.js` also opens the project in PostgreSQL. Once bSCADA has started on SQLite, changing
`settings.js` copies the SQLite project to PostgreSQL at the next start (see below): use the editor
button instead.

The plugins go with the switch: a copy adds the old storage's recorded plugins to the new one, and
the server installs the plugins the new storage records and it is missing before the runtime starts
again (see [Plugins and the project store](Settings.md#plugins-and-the-project-store)).

### Users after a switch

After a switch to another database or schema, bSCADA uses the users and roles stored there:

* **The database already has users** (for example from another bSCADA): they are used as they are. Nothing is
  copied over them.
* **The database has no users yet**: the users of the local SQLite store are copied to it once. Without local users,
  the default account `admin` / `123456` is created.

With security on, everyone signed in before the switch is signed out, and the editor asks to sign in again: sign in
with an account of the new database. The sessions of the previous users are no longer valid, even when a user with
the same name exists in the new database. A browser that was showing views without signing in stays connected.
A switch to another project of the same schema keeps the same users, and nobody is signed out.

The security settings (**Settings → Authentication**: security on or off, the editor-only mode, the user roles, the
session durations and the secret) are stored in the database with the users, in the table `security_settings`. After
the switch, bSCADA applies the database's settings over its own. A database without them gets the settings of this bSCADA.
See [Settings](Settings.md#authentication).

### Several bSCADA on the same project

All the bSCADA connected to the same database **and schema** with the same `storage.project` share the
project. Every write sends a PostgreSQL `NOTIFY fuxa_project` with the changed tables and project ids; the
other bSCADA listen (`LISTEN`, own connection, reconnects every 5 s) and, about one second after the last
change, reload the project and update only what changed, like an edit made on that bSCADA:

- views, texts, layout, charts, locations...: the project reload only;
- devices: only the added or changed devices are restarted and the removed ones stopped, then the alarms
  are reset; a change of the device credentials (`devicesSecurity`) restarts all the devices (the change
  does not say which device);
- alarms: the alarms and the notifications are reset; notifications: the notifications; scripts: the
  scripts; reports: the report jobs;
- the browsers are told: the views reload the project, the editor shows a message to click for reloading
  (a view open in the editor may have changes not saved yet);
- the plugin list of the store (a plugin installed or removed in Settings → Plugins): the other bSCADA
  install the listed plugins they are missing, without reloading the project, and restart their
  runtime only when they installed one. A reconnected listener checks the list too. See
  [Plugins and the project store](Settings.md#plugins-and-the-project-store).

Several bSCADA can start at the same time on a new, empty schema: the first one creates the tables (a
PostgreSQL advisory lock per schema), the others wait for it and then use them.

A bSCADA on another schema, or on another project of the same schema, is not notified (a change without
project ids, sent by an older bSCADA, is applied by all). When the listener connection was lost the
runtime is restarted after it reconnects (changes in the meantime are unknown). Only the project is
shared, with the users, the roles and the security settings of the schema: the other application settings (DAQ,
SMTP, alarms history, rate limits...) stay in each bSCADA `_appdata`.

The OpenID Connect login keeps its pending state in the memory of each bSCADA: behind a load balancer
route `/api/auth/oidc/*` with sticky sessions (see [OpenID Connect](oidc-security.md)).

### Switch by editing settings.js

If `storage.type` is changed by hand in `settings.js` (and there is no `storage` in `mysettings.json`),
bSCADA copies the project at the next start, with the same backup. The file `_appdata/prjstorage.json`
records which storage holds the current project. If the copy fails (e.g. PostgreSQL not reachable)
bSCADA logs an error and keeps using the previous storage; the copy is tried again at the next start.
To go back from PostgreSQL to SQLite the `storage.postgres` block must still point to the database.

## 3. Copy with the command line tool (optional)

Stop bSCADA, then from the `server` folder:

```bash
# target from storage.postgres of _appdata/settings.js, or from the --pg-* options
PGPASSWORD=change-me npm run migrate-storage -- --from sqlite --to postgres \
    --pg-host localhost --pg-port 5432 --pg-db fuxa --pg-user fuxa --verify
```

| Option | Meaning |
|--------|---------|
| `--sqlite-path <file>` | source, default `_appdata/project.fuxap.db` |
| `--settings <file>` | read the target from `storage.postgres` of this `settings.js` (default `_appdata/settings.js`) |
| `--pg-host`, `--pg-port`, `--pg-db`, `--pg-user`, `--pg-password`, `--pg-schema`, `--pg-ssl` | target, override the settings; the password can also be given with `PGPASSWORD` (better than the command line) |
| `--force` | the target tables are not empty: empty them and copy again |
| `--verify` | after the copy, compare every row of the two databases |
| `--verify-only` | only compare, copy nothing |

The tool:

- opens the SQLite file **read-only**, it is never changed;
- creates the tables and copies every table in **one transaction**: on any error (for
  example a value that is not valid JSON) everything is rolled back and nothing is written;
- **refuses** to write into non-empty tables unless `--force` is given;
- copies **every project** of the store (the `projects` table with titles and permissions, the rows
  remapped to the new project ids); an old SQLite file from before the single store (no `projects`
  table) is copied as the project `default`;
- `--force` also removes the target projects that are not in the source;
- keeps the row order (the order of the views in the editor);
- prints the rows copied per table: `Migrated 4 general, 5 devices, 6 views, 1 locations.`

Exit code: `0` done, `1` failed (rolled back), `2` invalid options or target not empty.

## 4. Switch bSCADA to PostgreSQL by hand

In `server/_appdata/settings.js` (restart bSCADA after the change):

```js
storage: {
    type: 'postgres',
    postgres: {
        host: 'localhost',
        port: 5432,
        database: 'fuxa',
        user: 'fuxa',
        password: 'change-me',
        ssl: false,             // or the node-postgres ssl options: { rejectUnauthorized: false, ca: '...' }
        maxPoolSize: 10,
        // schema: 'fuxa',      // default public
        // connectionTimeout: 10000
    }
},
```

On start the log shows `prjstorage.connected-to fuxa@localhost:5432/fuxa database`. If the
database cannot be reached bSCADA logs `prjstorage.bind failed! cannot connect to PostgreSQL
... check settings.storage.postgres`: if the project is still in SQLite (switch pending) bSCADA
keeps using SQLite and copies the project at the next start, otherwise the project is not loaded.

If the database is empty, the existing SQLite project is copied into it on this first start;
without an SQLite project bSCADA starts with the default empty project.

## Going back to SQLite

From the editor (**Project storage** → **SQLite** → **Switch and copy project**) or by setting
`storage.type` back to `'sqlite'` and restarting: the project, with the changes made on PostgreSQL,
is copied back to `project.fuxap.db` (the previous file is saved as a backup).

## Repeater queries on the project database

A Repeater **DB** line can query the project with the **FUXA Project DB** entry, which follows the storage selected
here. The tables are `general`, `views`, `devices`, `texts`, `alarms`, `recipes`, `notifications`, `scripts`,
`reports`, `locations`, `arMarkers`, plus `tags` (the tags of all devices). Columns: `id`, `name`, `value` (the JSON)
and one per item property. They hold the project as the viewer of the Repeater gets it: views filtered by
permission, without credentials (device passwords and user names, tokens, server script code, notification and
report receivers), also for admins. `devicesSecurity` is not available.

- **FUXA Project DB (SQLite)** (SQLite storage): the tables in a temporary in-memory database, SQLite syntax
  (`json_extract`, `json_each`, `random()`), booleans as 1/0.
- **FUXA Project DB (PostgreSQL)** (PostgreSQL storage): PostgreSQL syntax, the tables are temporary tables of the
  query transaction (`value` and object properties `jsonb`, booleans `boolean`, numbers `double precision`, column
  names in lower case, e.g. `tags.deviceid`, unquoted `deviceId` matches it), together with your own tables of the
  same database. It runs with a separate **reader login**, in a transaction that is read-only for the query (one
  statement, `statementTimeout` default 30 s). Set the reader from the editor Setup rail in **Settings → Project storage → Repeater
  reader login** (or `storage.postgres.reader` in the settings).

```sql
-- PostgreSQL: enabled devices with their tag names and a position
SELECT d.id, d.name AS device,
  (SELECT string_agg(t.name, ', ') FROM tags t WHERE t.deviceId = d.id) AS tags,
  round((47.6573 + (random() - 0.5) * 0.1)::numeric, 6) AS lat,
  round((23.5684 + (random() - 0.5) * 0.1)::numeric, 6) AS lon
FROM devices d WHERE d.id LIKE 'd_%' AND d.enabled ORDER BY d.name
```

Create the reader login with access only to your tables (it needs no access to the bSCADA schema; it creates only
temporary tables, the `TEMP` privilege that PostgreSQL grants to everyone by default):

```sql
CREATE ROLE fuxa_reader LOGIN PASSWORD '...';
GRANT USAGE ON SCHEMA plant TO fuxa_reader;
GRANT SELECT ON plant.items, plant.sites TO fuxa_reader;
```

```js
storage: {
    type: 'postgres',
    postgres: { /* ... */, reader: { user: 'fuxa_reader', password: '...' } }
},
```

bSCADA refuses to run the query when the reader login, or a role it is member of, is superuser, is one of
`pg_read_all_data`, `pg_read_server_files`, `pg_write_server_files`, `pg_execute_server_program`, or can read
a table with the name of a project table (in any schema, also the `prjstorage_backup_*` copies). Do not grant it
views or functions that read the project tables: they run with the privileges of their owner. The reader password
is never returned by the API nor written to the log.

The same check applies to a Repeater DB line on a **PostgreSQL DAQ storage**: the query runs read-only, one statement,
`statementTimeout` (default 30 s), and is refused when the DAQ login can read the project tables or is superuser (for
example the DAQ and the project storage in the same database with the same login). Give the queries a login of their
own with `daqstore.reader`; the DAQ login still writes the values:

```sql
CREATE ROLE fuxa_daq_reader LOGIN PASSWORD '...';
GRANT USAGE ON SCHEMA daq TO fuxa_daq_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA daq TO fuxa_daq_reader;
-- tables bSCADA creates later (per-device / per-project): as the DAQ login creates them
ALTER DEFAULT PRIVILEGES FOR ROLE fuxa IN SCHEMA daq GRANT SELECT ON TABLES TO fuxa_daq_reader;
```

```js
daqstore: {
    type: 'postgreSQL', /* url, database, schema: 'daq', credentials ... */
    reader: { user: 'fuxa_daq_reader', password: '...', statementTimeout: 30000 }
},
```

## Upgrading an existing database to the single-store schema (SQL)

If you are upgrading a bSCADA installation created **before** the single-store multi-project
change, **the server detects the old format at startup and applies the SQL migration
automatically** (the log shows `old database schema detected, applying single-store migration`).
A store is considered old when the project tables exist but the `projects` table does not;
a brand-new store is created with the current schema instead. No settings change is needed.

You can also run the one-way SQL script yourself on a **backup copy** first, for example to
inspect the change or before switching `settings.storage.type`:

| Store | Script | Command |
|-------|--------|---------|
| SQLite | `server/runtime/project/storage/sqlite/migrate-to-single-store.sql` | `sqlite3 _appdata/project.fuxap.db < server/runtime/project/storage/sqlite/migrate-to-single-store.sql` |
| PostgreSQL | `server/runtime/project/storage/postgres/migrate-to-single-store.sql` | `PGOPTIONS="-c search_path=<project-schema>" psql -1 "<connection>" -f server/runtime/project/storage/postgres/migrate-to-single-store.sql` |

The PostgreSQL script contains plain SQL (no psql meta-commands) so the server can execute it
directly. When running it with `psql`, `-1` wraps the whole file in one transaction and
`PGOPTIONS` selects the project schema (omit it to use `public`). On Windows PowerShell set
`$env:PGOPTIONS='-c search_path=myschema'` before calling `psql`.

Both scripts:

- create the `projects` table (with the `default` project, given explicit full access
  `{ "groups": 255, "roles": [] }` instead of a null permission);
- add `project_id` to every project table and change its primary key to `(name, project_id)`;
- assign every existing row to the default project;
- add the `permission` column and the `project_id` indexes.

The stored JSON, the row order and the PostgreSQL `seq` values are preserved, so the project
looks identical after the upgrade. The default project keeps the original file/table names,
so no settings change is needed. Run the script **once** on an old-schema database; on a new
database let bSCADA create the schema normally.

See [Project storage schema](storage-schema.md) for the resulting table layout.
