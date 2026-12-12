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
