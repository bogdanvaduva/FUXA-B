# ADR-002: Alarms access the store through the prjstorage facade, on its single connection

Status: accepted, 2026-12-13

## Context

Two architectures were considered. (a) A separate alarm storage module with its own backends —
a second SQLite connection to `project.fuxap.db`, or its own PostgreSQL pool built from
`settings.storage.postgres` — mirroring how DAQ (spec 005) and the users store (spec 006) keep
their own connections. (b) Dedicated methods on the project storage backends, forwarded by the
`prjstorage` facade, with `runtime/alarms/alarmstorage.js` becoming an adapter over the facade
(keeping today's exported API).

## Decision

Option (b). The facade already owns backend selection, the connections, the active project id and
`switchTo`; alarm methods default to the backend's active project exactly like `getSection`, so a
project switch (backend re-init) re-scopes alarms with no pid handling in the alarms module, and
re-`init` after an HA stop/start is a no-op rebind instead of opening another connection.
`alarmstorage` requires the facade directly (no cycle: the facade does not require the alarms
module) and test dependency maps are updated accordingly.

## Consequences

* SQLite keeps a single writer connection to the project file — no `SQLITE_BUSY` contention
  between an alarm transaction and a project save, and no WAL-mode change to existing files.
* The switch/copy/delete coordination (ADR-003) lives where `switchTo` already lives; a separate
  alarm store would have duplicated that logic and re-keying by project name.
* The price is coupling: the generic storage contract in `storage/interface.md` gains an
  alarm-specific section both backends must implement, and the five test suites that initialise
  `alarmstorage` against a bare `workDir` must initialise the facade (or the adapter must fall
  back to initialising it) — handled as test migration work, not a production-code shim.
* Alarm writes do not send `fuxa_project` NOTIFY: they are operational rows on the processing
  server only, and notifying would reload definitions on every instance for every alarm toggle.
