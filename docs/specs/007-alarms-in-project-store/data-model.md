# Data model 007: alarm state and history in the projects database

No settings change. `settings.alarms.retention` (where set by hand) keeps its meaning and its
values (`none`, `day1`, …, `year5` — see `runtime/utils.getRetentionLimit`); it now deletes only
the running project's chronicle rows. The alarm *definitions* stay in the key/value `alarms`
table, unchanged.

## Tables (both backends, same names)

Created with `IF NOT EXISTS` on every backend init (and listed in the PostgreSQL `schema.sql` for
fresh schemas and for the migration tool). Names are lower-case single words so they are identical
in SQLite and in PostgreSQL (unquoted identifiers fold to lower case there). They are **not**
`TableType` tables: `clearProject` must never delete them and `exportTables` must not include them.

### `alarmstate` — current alarms, one row per alarm of a project

| Column | SQLite | PostgreSQL | Meaning |
|---|---|---|---|
| `nametype` | `TEXT NOT NULL` | `TEXT NOT NULL` | alarm id as today: `<name>^~^<type>` |
| `project_id` | `INTEGER NOT NULL REFERENCES projects(id)` | `INTEGER NOT NULL REFERENCES projects(id)` | owning project |
| `type` | `TEXT` | `TEXT` | `highhigh`/`high`/`low`/`info`/`action` |
| `status` | `TEXT` | `TEXT` | `N`, `NF`, `NA` or `''` |
| `ontime` / `offtime` / `acktime` | `INTEGER` | `BIGINT` | epoch ms; nullable. BIGINT on PostgreSQL because epoch ms exceeds 32-bit |

Primary key `(nametype, project_id)`; index `idx_alarmstate_project_id` on `(project_id)`
(the lookups filter by project first).

### `alarmchronicle` — alarm history, one row per activation

| Column | SQLite | PostgreSQL | Meaning |
|---|---|---|---|
| `sn` | `INTEGER PRIMARY KEY AUTOINCREMENT` | `BIGSERIAL PRIMARY KEY` | row identity, assigned on insert; preserved by copies/imports |
| `project_id` | `INTEGER NOT NULL REFERENCES projects(id)` | `INTEGER NOT NULL REFERENCES projects(id)` | owning project |
| `nametype`, `type`, `status`, `text`, `grp`, `userack`, `value` | `TEXT` | `TEXT` | as today's `chronicle` columns (`value` may be NULL) |
| `ontime` / `offtime` / `acktime` | `INTEGER` | `BIGINT` | epoch ms; nullable |

Indexes: `(project_id, ontime)` for the history range query, `(project_id, nametype, ontime)` for
the upsert lookup in `setAlarmRows`. Foreign keys are declared as in the other scoped tables
(enforced on PostgreSQL, declarative on SQLite); `deleteProject` deletes these rows explicitly
before the `projects` row.

The chronicle upsert key is `(project_id, nametype, ontime)`: writing an alarm whose activation
already has a chronicle row updates that row (on → off → ack stay one history entry), exactly as
today's `INSERT OR REPLACE` with the `(SELECT Sn …)` subquery — scoped to the project now.

### `alarmmeta` — store-wide marker

| Column | Type | Meaning |
|---|---|---|
| `name` | `TEXT PRIMARY KEY` | one row used: `legacyCopied` |
| `value` | `TEXT` | ISO timestamp of the legacy copy (informational) |

Not project-scoped: the legacy file belongs to whichever project was running when the server was
upgraded, once per store.

## Row shapes at the facade boundary

Backend/facade alarm methods exchange plain rows with the legacy column names, so
`runtime/alarms/alarmstorage.js` stays a thin adapter and the manager code does not change:

* state row: `{ nametype, type, status, ontime, offtime, acktime }` (`getAlarmState` selects
  exactly these — no `project_id`/`sn`, matching today's `SELECT *` result the manager reads);
* chronicle row: `{ sn, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value }`;
* write row (`setAlarmRows` input): the chronicle fields plus `toremove` (boolean). The adapter
  maps an `Alarm` object to it: `nametype = alr.getId()`, `grp = alr.subproperty.group || ''`,
  `text = alr.subproperty.text`, `status = alr.status || ''`, `userack = alr.userack || ''`,
  times `?? null` (0 preserved), and `value` normalised (below).

`value` normalisation (adapter side, so both backends store the same text): `null`/`undefined` →
NULL; boolean → `1`/`0`; object → `JSON.stringify`; number/string unchanged. This matches what
the SQLite file stored (TEXT affinity turned numbers/booleans into their text form) — today's
readers already receive strings such as `'42'`.

## Legacy file mapping (`alarms.fuxap.db` → project store)

| Legacy | New | Notes |
|---|---|---|
| `alarms.*` | `alarmstate` + active `project_id` | same column names |
| `chronicle.*` | `alarmchronicle` + active `project_id` | `sn` preserved; a `value` column missing in very old files reads as NULL |
| — | `alarmmeta.legacyCopied` | set only after the copy succeeds (or immediately when no legacy file exists) |

Bulk inserts (legacy copy, switch imports) preserve `sn`; the PostgreSQL sequences are then reset
to `MAX(sn)` (`setval(pg_get_serial_sequence(...))`), and `projects` ids created for missing names
with explicit ids are followed by the same reset. SQLite `AUTOINCREMENT` tables track the maximum
explicit id themselves. Runtime writes never specify `sn` (update-then-insert, see design.md §2).

## What is deliberately not in the model

* No `seq` column and no JSON `value`: these tables are operational rows with typed columns and
  range queries, not key/value sections (ADR-001).
* No per-project marker, no row-level origin/server column: the processing server is the only
  writer (HA lease), as today.
