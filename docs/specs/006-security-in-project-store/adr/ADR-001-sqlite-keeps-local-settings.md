# ADR-001: With the SQLite users store the security settings stay in mysettings.json

Status: accepted, 2026-12-13

## Context

FR-1 puts the security settings in the store of the users. For the SQLite users store this could mean a table in
`users.fuxap.db` or the current `mysettings.json`.

## Decision

With the SQLite users store nothing changes: the settings stay in `mysettings.json` and `settings.js`.

## Consequences

* AC-8 holds with no migration. Editing `mysettings.json` by hand, for example to turn security off and recover an
  installation, keeps working.
* A single SQLite server has no other server to share the settings with, so nothing is lost.
