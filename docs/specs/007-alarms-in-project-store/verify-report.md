# Verify report 007: Alarm state and history in the projects database

Date: 2026-12-13. Gate: **green**. All runs on Node 22.23.3 (`cd server && npm test`).

| AC | Evidence | Result |
|---|---|---|
| AC-1 (FR-1) | PostgreSQL leg of `test/storage/projectStorageContract.test.js` "alarm tables (spec 007)": state/history round-trip, chronicle upsert-by-activation, ts `BIGINT` rows in the schema; `projectStorageSwitch.test.js` "carries alarm state, history and marker to PostgreSQL and back" reads the rows back from PostgreSQL. The adapter logs `alarmsstorage.connected-to projects database (PostgreSQL ...)` (`runtime/alarms/alarmstorage.js`) and never creates a file: it only reads a pre-existing `alarms.fuxap.db` read-only for the one-time copy (asserted absent after writes in `test/storage/appDbQuery.test.js`). | pass |
| AC-2 (FR-1) | SQLite leg of the same contract section; `test/storage/storage-insert-select.test.js` "insert/select alarms and history works" (rows in `project.fuxap.db`, value stored as `'42'`); `appDbQuery.test.js` asserts no `alarms.fuxap.db` exists after writes. | pass |
| AC-3 (FR-2) | `test/alarms/alarmProjectScope.test.js` "each project shows only its own state and history; clearing B leaves A untouched" (same `nametype` in A and B through the real manager + facade, `switchTo(empty/use)`); contract "rows are isolated per project". | pass |
| AC-4 (FR-3) | `test/alarms/alarmLegacyCopy.test.js` "copies state and history once on first init and leaves the legacy file unchanged" (sha256 of the file identical, no `-wal`, history rows read back); `storage-insert-select.test.js` rewritten "copies a legacy alarms file with the old chronicle schema (no value column) on first init" (`value` NULL). | pass |
| AC-5 (FR-3) | `alarmLegacyCopy.test.js` "does not copy again after the history is cleared" (clear → close → init → still empty) and "a legacy file appearing after a no-file upgrade is not copied"; the corrupt-file case logs `failed-to-copy-legacy`, starts empty with no marker, and copies on the next init after the file is fixed (approved Q2). | pass |
| AC-6 (FR-4) | `projectStorageSwitch.test.js` "carries alarm state, history and marker to PostgreSQL and back" (live `switchTo` both ways, key/value `rows` count unchanged at 5); the at-start copy (`_initWithCopy`/`_copy`) is covered by the existing switch suite cases; contract "export/importAlarmTables re-keys projects by name into a fresh store" (different target ids, `sn` preserved, marker carried); `scripts/migrate-storage.js` PG test "copies alarm state, history and the legacy marker" including `--verify` and the non-empty refusal/`--force` path. Same-store copy-to-new carries state only with empty history (`projectsMulti.test.js` "copies the current project to a new project", approved Q1). | pass |
| AC-7 (FR-5, FR-6) | Contract "deleteProject deletes only that project alarm rows" (other project's rows remain; returned `rows` stays the key/value count; the backup contains the deleted project's alarm rows — SQLite file and PostgreSQL backup schema both checked); contract "history range, clearAlarms(all), retention and removeAlarmState are scoped to one project" (`clearAlarmsHistoryBefore` deletes only the running project's old rows); `alarmProjectScope.test.js` clearing B leaves A. | pass |
| AC-8 (FR-7) | The five pre-existing alarm suites pass unchanged against the adapter: `alarmAckPermissions.test.js` (permitted/not-permitted acknowledgement, bulk preflight), `alarmHistory.test.js` (incl. the report integration case and alarm actions), `alarmStatusAuthorization.test.js`, `nodeRedAlarmHistoryTimestamps.test.js`, `storage-insert-select.test.js`. `alarmProjectScope.test.js` "restart(true) clear empties the running project state and preserves its history" (the `alarmsMgr.clear()` semantics of a live switch). Reports/scripts SQL access: `test/storage/appDbQuery.test.js` — the FUXA App DB node now serves `alarms`/`chronicle` from the project storage (read-only, attached notifications and the temp `devices` table unchanged); this reader of the old file was found during implementation and fixed under FR-7. | pass |
| AC-9 (regression) | Server suite on Node 22, no PostgreSQL: **1607 passing, 78 pending, 0 failing**. With `FUXA_TEST_PG` set (PostgreSQL legs on): **1684 passing, 1 pending, 0 failing**. No client, REST/socket or settings changes (diff reviewed: `settings.default.js` comment only, no version bump). | pass |

Environment note: Docker was unavailable on this machine (socket not writable), so the
PostgreSQL legs ran against a local embedded PostgreSQL 19 on port 55432 with
`FUXA_TEST_PG=postgres://fuxa:fuxa@127.0.0.1:55432/fuxa`, instead of
`test/compose.postgres.yml`. The gated suites are backend-driven and need no Docker-specific
behaviour.

Deviations from design.md recorded during implementation, both still within the PRD:

- `importAlarmProject` replaces the target chronicle whenever `data.chronicle` is an array
  (an empty array clears it, as TASK-704's acceptance requires for `history: false`); a
  missing chronicle leaves it untouched. (Design §2 said "only when non-empty".)
- `runtime/storage/daqstorage.js` `_queryAppDb` (FUXA App DB SQL node) was repointed from
  the legacy `alarms.fuxap.db` file to the project storage; see AC-8.
- Facade `close()` clears `currentSettings`, so the alarm adapter re-initialises the store
  after a close instead of waiting on a stale `whenReady()`.
