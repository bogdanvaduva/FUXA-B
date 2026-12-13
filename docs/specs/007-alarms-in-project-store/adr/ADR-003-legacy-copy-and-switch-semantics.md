# ADR-003: Legacy `alarms.fuxap.db` is copied once (marker-guarded); switch semantics per operation

Status: accepted, 2026-12-13

## Context

Servers in the field have an `alarms.fuxap.db` with current state and history. The PRD (FR-3)
requires carrying it over once, keeping the file, and never copying again — clearing the history
in the new store must stick. PRD open questions 1–3 (approved as proposed) also fix which rows
follow a storage switch or a copy to a new project, what happens when the copy fails, and how
large histories are treated.

## Decision

* **Copy-once**: the alarm adapter checks a marker row in the new store at init. Absent marker +
  existing legacy file ⇒ copy state and history for the active project in one transaction, then
  set the marker. Marker present ⇒ never copy again. No legacy file ⇒ nothing to copy (the marker
  is set so a later-appearing stale file is not imported either; design phase confirms). The
  legacy file is only read, never modified or deleted.
* **Failure**: any error during the copy leaves the marker unset, logs the error and lets the
  server start on the empty new store; the next start retries. The legacy data remains in the
  untouched file, so nothing is lost.
* **Size**: the whole chronicle is copied; the existing retention cleanup then applies.
* **Switch/copy/delete**: a storage switch of the same project (live `switchTo` or the startup
  copy) carries state **and** history, re-keyed by project name in the target store. Copying a
  project to a **new** project name carries the current state only, with an empty history.
  `use`/`empty` switch modes move nothing. Deleting a project deletes its alarm rows; whole-store
  backups (`VACUUM INTO` / backup schema) include the alarm tables.

## Consequences

* AC-4/AC-5 are testable exactly: copy happens once, clear-then-restart stays cleared, a forced
  copy failure retries next start.
* Two processing servers starting together on one PostgreSQL store race the copy; the marker is
  checked and set inside the copy transaction, so the loser copies nothing (check-and-set in one
  transaction — design phase pins the exact guard per backend). Double-active non-HA servers
  remain unsupported for alarms, as today.
* Downgrading to a pre-007 build reads the stale legacy file again and ignores the new tables —
  accepted and documented; the kept file is what makes the one-time copy and a rollback possible.
