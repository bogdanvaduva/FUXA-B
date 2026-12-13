# ADR-002: Security changes are notified on the project storage channel

Status: accepted, 2026-12-13

## Context

FR-4 needs the other servers of the database to apply a change without a restart. The project storage already
has a LISTEN connection per server on its NOTIFY channel, filtered by schema and origin.

## Decision

`saveSecurity` sends `pg_notify` on the same channel with `{ origin, schema, tables: [], security: true }`. The
listener passes `{ security: true }` to the runtime, which syncs the security settings and doesn't reload the project.

## Consequences

* No second listener connection.
* An older server receives `tables: []` and ignores it: it applies nothing, as before.
* While the listener is down, the change is applied at the next restart or reconnection: a reconnection restarts the
  runtime, and the restart syncs again.
