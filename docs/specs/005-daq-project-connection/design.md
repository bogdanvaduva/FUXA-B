# Design 005: DAQ storage on the project's connection

## 1. `runtime/storage/daq-connection.js`

| Function | Returns |
|---|---|
| `usesProjectConnection(settings)` | `true` when `daqstore.type === 'postgresql'` and `daqstore.useProjectConnection === true` |
| `status(settings)` | `'off'`, `'used'` (project storage is PostgreSQL) or `'fallback-sqlite'` (it isn't) |
| `effectiveType(settings)` | `'SQlite'` when the status is `fallback-sqlite`, else `daqstore.type` (`'QuestDB'` mapped as today) |
| `connection(settings)` | `{ host, port, database, user, password, ssl, schema }`: from `project/storage/postgres.getConnectionOptions(settings)` when the project connection is used, else from `daqstore.url` (hostname, port, default 5432), `daqstore.database`, `daqstore.credentials`, `daqstore.schema` |
| `isProjectTable(name)` | `true` when `name`, lowercased, is a project storage table: the `TableType` values, `projects`, `users`, `roles`, `fuxa_ha_lease` |

## 2. DAQ PostgreSQL backend (`runtime/storage/postgresql/index.js`)

* `init`: the credentials check applies to the own connection only. The pool is built from `connection(settings)`, with `ssl`.
* The reader pool is built from the same host, port, database and ssl.
* When the project connection is used, a table (app level or a device's) that `isProjectTable` matches is refused
  with an error in the log, and no value is written to it.

## 3. `daqstorage._getDbType()`

Returns `daqConnection.effectiveType(settings)`. On a fallback, `reset()` logs a warning once:
`daqstorage: the project storage is not PostgreSQL, the history is recorded in SQLite`.

## 4. API

* `POST /api/settings`: when `daqstore.type === 'postgresql'` and `useProjectConnection` is set, `tableName` that
  `isProjectTable` matches answers `400 { error: 'invalid_table', message }`, and `url`, `database`, `schema`,
  `credentials` are removed from the saved `daqstore`.
* `GET /api/settings`: adds `daqstoreStatus: { projectConnection: status(settings) }`.

## 5. Client

* `DaqStore.useProjectConnection?: boolean` (model, copy constructor).
* App settings, DAQ tab, PostgreSQL block: checkbox **Use the project's connection** (`dlg.app-settings-daqstore-project-connection`).
  It is disabled while `/api/project-storage` reports a current type other than `postgres`, with the hint
  `dlg.app-settings-daqstore-project-connection-sqlite`. When it is checked, only **Table name** is shown.
* When the option is on and the project storage in use (`/api/project-storage` `current.type`) is not `postgres`, the warning `dlg.app-settings-daqstore-project-connection-fallback` is shown. This is the same rule as `daqstoreStatus` (the settings service keeps only the known settings fields, so the dialog reads the storage it already loads).
