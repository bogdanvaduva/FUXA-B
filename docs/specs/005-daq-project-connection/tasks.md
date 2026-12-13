# Tasks 005

| Task | Content | Acceptance |
|---|---|---|
| TASK-501 | `daq-connection.js` and its use in the PostgreSQL DAQ backend and `daqstorage._getDbType` | **Given** the option on and project storage PostgreSQL, **when** the backend starts, **then** its pool uses the project host, database, login and schema (AC-3, AC-4). **Given** project storage SQLite, **then** the type is SQLite (AC-5). **Given** the option off, **then** the own connection is used (AC-7). **Given** a project table name, **then** nothing is written to it (AC-6). |
| TASK-502 | `POST /api/settings` validation and cleanup, `GET /api/settings` `daqstoreStatus` | **Given** `tableName: 'views'`, **then** 400 (AC-6). **Given** the option on, **then** the saved `daqstore` has no URL, database, schema or credentials (AC-2). **Then** `daqstoreStatus` follows the project storage (AC-5). |
| TASK-503 | Client model, checkbox, hidden fields, hints; `en.json` keys; build | **Given** project storage SQLite, **then** the checkbox is disabled with the hint (AC-1). **Given** it is checked, **then** only the table name is shown (AC-2). |
| TASK-504 | Docs (Settings, storage-migration), CHANGELOG, verify report | Every AC has evidence (AC-8). |
