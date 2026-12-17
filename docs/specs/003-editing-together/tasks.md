# Tasks 003: Editing together

| | |
|---|---|
| Status | Done 2026-12-12, see [verify-report.md](verify-report.md) |

| Task | Title | FR / AC |
|---|---|---|
| TASK-001 | Revisions module, `setProjectData` uses `sectionOf` | FR-1, AC-8 |
| TASK-002 | API: revision check, `{ key, rev }`, `GET /api/project/revisions` | FR-3, FR-4, FR-5, AC-2…AC-5 |
| TASK-003 | Presence module and socket wiring | FR-8, AC-7 |
| TASK-004 | Client: revisions and conflict message | FR-2, FR-5, FR-6, AC-6 |
| TASK-005 | Client: presence in the editor views list | FR-8 |
| TASK-006 | Docs and changelog | — |
| TASK-007 | (Amended 2026-12-14) Presence across servers over PostgreSQL NOTIFY | FR-9, AC-10 |

## TASK-001
1. **Given** every `Set*`/`Del*` command and the general commands. **When** `sectionOf`. **Then** table and name match `setProjectData` (existing project tests stay green).
2. **Given** a stored row. **When** `revisionOf`. **Then** it is the hash of the stored text; `''` when missing.
3. **Given** two `withLock` calls on one key. **Then** the second starts after the first ends.

## TASK-002
AC-1 to AC-5 against the real API with the SQLite store.

## TASK-003
AC-7 with the live runtime harness.

## TASK-004
1. **Given** loaded revisions. **When** a view is saved. **Then** `rev` is sent and the answer's `rev` is stored.
2. **Given** a 409. **Then** the conflict message is shown and the error is passed on.
3. **Given** an item without a known revision. **Then** no `rev` is sent.

## TASK-005
The views list shows the other editors of a view; the editor reports the selected view.

## TASK-006
`docs/HowTo-Editing-Together.md` (mkdocs nav), `docs/Architecture.md` (phase 4 Done), `CHANGELOG.md`.

## TASK-007
1. **Given** two presence modules joined by a fake bus. **When** an editor of server A opens V. **Then** the room of P on server B gets A's editor on V; when it leaves, an empty list.
2. **Given** a remote entry. **When** `ttlMs` passes without a heartbeat. **Then** it is dropped and the room is told.
3. **Given** `bye` or `request`. **Then** the remote entries are dropped, or the local editors are published.
4. **Given** the PostgreSQL store (`FUXA_TEST_PG`). **When** two backends of the same schema publish. **Then** each receives the other's message and not its own.

## TASK-008 (amendment 2026-12-14, ADR-005)
1. **Given** a store with an item lock. **When** an item is saved through `withLock` with its `{ pid, key }`. **Then** the save runs inside `withItemLock(pid, key)`; a store without it (SQLite) runs the save as before.
2. **Given** the PostgreSQL store (`FUXA_TEST_PG`). **When** two backends of the same schema save the same item at the same time. **Then** the saves run one after the other and the second reads the first write; different items don't wait for each other; a failing save releases the lock.

## TASK-009 (amendment 2026-12-17)
1. **Given** loaded revisions. **When** the same view is saved twice before the first save answered. **Then** the second save is sent after the first answer, with the `rev` of that answer, and both are saved without a conflict message.
2. **Given** saves of two different items. **Then** neither waits for the other.
3. **Given** an item changed by another user. **When** two saves of it are queued. **Then** both are refused with 409, the message is shown once, and the queue is released.
