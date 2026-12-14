# Data model 018: installed plugins recorded in the project store

## 1. Tables (project store, store-wide: no `project_id`)

SQLite (`project.fuxap.db`):

```sql
CREATE TABLE IF NOT EXISTS plugins (name TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS storemeta (name TEXT PRIMARY KEY, value TEXT);
```

PostgreSQL (the store's schema):

```sql
CREATE TABLE IF NOT EXISTS plugins (name TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS storemeta (name TEXT PRIMARY KEY, value TEXT);
```

| Table.column | Meaning |
|---|---|
| `plugins.name` | npm package name (e.g. `node-opcua`, `@scope/pkg`) |
| `plugins.version` | the version installed when it was recorded (exact version, or a dist-tag) |
| `plugins.value` | JSON `{ "group": "connection-device", "type": "OPCUA", "module": "./opcua", "custom": false }` |
| `plugins.updated` | ISO time of the last write |
| `storemeta.name` = `'plugins.recorded'` | present once the list has been seeded (value: ISO time) |

These tables are not in `TableType`, `ScopedTables` or `ClearableTables`: project save, clear,
export (`exportTables`, `exportProject`) and import never read or write them, and the
`prjstorage_backup_*` copies don't include them.

## 2. `PluginEntry` (backend ↔ plugins module)

```js
{ name: 'node-opcua', version: '2.149.0', group: 'connection-device', type: 'OPCUA',
  module: './opcua', custom: false, updated: '2026-12-14T10:00:00.000Z' }
```

`getPluginList()` → `{ recorded: boolean, entries: PluginEntry[] }`.

## 3. `GET /api/plugins` (additive fields)

```json
[{ "name": "node-opcua", "type": "OPCUA", "version": "2.149.0", "current": "2.149.0",
   "group": "connection-device", "recorded": "2.149.0", "installError": "" , "...": "unchanged fields" }]
```

| Field | Meaning |
|---|---|
| `recorded` | version in the project store list, `''` when not listed |
| `installError` | message of the last failed install from the list on this server, `''` otherwise |

## 4. Settings (`settings.default.js`, version 1.7)

```js
plugins: { autoInstall: true, installTimeout: 300 }   // seconds per plugin
```

## 5. When the list changes (summary of ADR-003, ADR-004)

| Event | Effect on the list |
|---|---|
| Plugins dialog install succeeds | upsert the plugin with the installed version |
| Plugins dialog removal succeeds | delete the plugin |
| Start or storage switch, list never recorded | seed with this server's runtime plugins, set the marker |
| Copy of the project to another store | add the source list's entries the target lacks |
| Anything else (scan, open, empty project, other servers) | none |
