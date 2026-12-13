# ADR-001: Dedicated alarm tables in the project storage backends, not key/value tables

Status: accepted, 2026-12-13

## Context

The PRD moves alarm state and history into the projects database, per project. The project storage
has two ways to hold data: the generic key/value scoped tables (`TableType`, `name`/`project_id`/
JSON `value`), and backend-specific additions (the PostgreSQL `projects.permission` column, the
users store's `security_settings` table). The existing `alarms` key/value table already holds the
alarm *definitions*, so the state/history cannot reuse that name or shape.

## Decision

Both project storage backends get dedicated tables for the alarm state and the chronicle (plus a
small marker), created idempotently on every init, with dedicated methods. They are not registered
in `TableType`/`ScopedTables`/`ClearableTables` and do not take part in the generic
`getSection`/`setSection`/`clearProject` mechanics. The exact schema is design-phase material
(`data-model.md`); the shape mirrors today's `alarms`/`chronicle` rows plus `project_id`.

## Consequences

* `clearProject` (run before every project save) cannot wipe the alarm state/history, and
  `exportTables`/`importTables` stay bounded to the definitions-size data — the switch/copy of
  alarm rows is explicit facade coordination (ADR-003), not a side effect of the KV machinery.
* Both backends must implement the same alarm methods; a shared contract test (SQLite always,
  PostgreSQL when `FUXA_TEST_PG` is set) pins the behaviour, like the existing storage contract.
* Already-migrated PostgreSQL schemas get the tables from the every-init path under the existing
  startup lock — the same pattern as the additive `permission` column — not only from `schema.sql`.
