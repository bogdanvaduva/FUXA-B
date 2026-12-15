# ADR-009: Schedulers in the project store

Status: Accepted 2026-12-15 (found during the design)

## Context
The schedulers are stored in a local SQLite file `<workDir>/scheduler.db` on each server, without a project. Stage 4 runs schedulers per project, and in scaled mode the worker holding a project lease, possibly on another machine, must run them after a takeover without running a slot twice. A local file is not visible to the other servers. The same gap exists today for an HA standby (spec 004) taking over.

## Decision
Move the schedulers into the project store as the project table `schedulerstate` (`project_id`, `id`, `data`, `last_run`, timestamps), in SQLite and PostgreSQL, the same way spec 007 moved the alarm state. Copy `scheduler.db` once under the open project; keep the old file untouched. `last_run` records the last slot run per event, written before the actions run.

## Consequences
* Schedulers follow the project: storage switch, project delete, HA takeover and scaled mode all see the same rows.
* `scheduler.db` is no longer used after the copy (documented in CHANGELOG and Known limitations removed if listed).
* One more `TableType`: stubs of `prjstorage` in the tests need it.
