# ADR-001: Resolve the DAQ connection when the backend is created

Status: accepted, 2026-12-13

## Context

"Use the project's connection" could be done by copying the project storage connection into `settings.daqstore`
when the settings are saved, or by resolving it each time the DAQ backend is created.

## Decision

The setting only holds the flag. The connection is resolved from `settings.storage.postgres` whenever a DAQ
PostgreSQL backend is created (start, restart, project storage switch).

## Consequences

* The history follows a project storage switch with no extra code, and the project password is not written twice in `mysettings.json`.
* The history login is the project login. The SQL queries of the Repeater (`query`) are then refused by the existing
  safety check unless a DAQ reader login is set. This is the documented behaviour for a DAQ login that can read the project.
