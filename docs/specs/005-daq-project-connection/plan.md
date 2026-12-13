# Plan 005: DAQ storage on the project's connection

Approved PRD: [prd.md](prd.md). Blanket approval of the phases, 2026-12-13.

## Architecture

```
settings.daqstore { type: 'postgresql', useProjectConnection: true, tableName }
        │
        ▼
runtime/storage/daq-connection.js ── resolves ──► settings.storage.postgres (project storage connection)
        │                                  or ──► settings.daqstore url / database / schema / credentials
        ▼
daqstorage._getDbType()  ── project storage not PostgreSQL ──► SQLite (fallback, FR-5)
        │
        ▼
runtime/storage/postgresql (pool, reader pool, table creation) ── refuses project table names (FR-6)
```

* One new module, `runtime/storage/daq-connection.js`, owns the decision: which type is used, which connection, and
  why the fallback applies. The PostgreSQL DAQ backend and `daqstorage` ask it and keep no copy of the rule.
* The connection is resolved when the DAQ backend is created. A project storage switch already restarts the runtime,
  and the restart resets the DAQ nodes, so the next nodes use the new connection (FR-4). No new event is needed.
* `POST /api/settings` refuses a project table name (400) and drops the own connection fields when the option is on (FR-2, FR-6).
* `GET /api/settings` adds `daqstoreStatus`: `{ projectConnection: 'used' | 'fallback-sqlite' | 'off' }` for the settings dialog (FR-5).
* Client: a checkbox in the PostgreSQL DAQ block, enabled only when the project storage is PostgreSQL (the dialog
  already loads `/api/project-storage`). When it is on, only the table name is shown.

## Decisions

* [ADR-001](adr/ADR-001-resolve-at-backend-creation.md): resolve the connection when the backend is created, not stored in the settings.
