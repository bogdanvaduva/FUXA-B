# Plan 003: Editing together

| | |
|---|---|
| Status | Approved 2026-12-12 |
| PRD | [prd.md](prd.md) |

## Architecture

* **Revisions** (`server/runtime/project/revisions.js`): the revision of an item is a hash of its stored row (`sha1` of the stored text, 16 hex characters); `''` when the item doesn't exist. Nothing new is stored, so there is no schema change and every server of a PostgreSQL store computes the same revision (ADR-001).
* **Check on save** (`POST /api/projectData`): with `rev` in the body, the server reads the stored row, compares and refuses with 409 before writing. Saves of the same item in one process are serialized, so two saves can't both pass the check. The answer of a save is `{ key, rev }`.
* **Revisions of a project**: `GET /api/project/revisions` returns `{ "<table>:<name>": rev }` for every row of the project.
* **Editor**: the web API service of the client keeps the revision map, adds `rev` to every save and delete it knows the item of, updates the map from the answers, and shows the conflict message (ADR-002: in the transport layer, so the 25 save call sites don't change).
* **Presence** (`server/runtime/live/presence.js`): the editor sends `editor-presence { viewId }`; the server keeps the view on the socket and sends `editor-presence { editors: [{ id, user, viewId }] }` to the project room when it changes or a socket leaves (ADR-003). With a PostgreSQL store the servers exchange their editors over NOTIFY, so the list covers every server of the store (ADR-004, amended 2026-12-14).

## ADRs

* [ADR-001 Revision = hash of the stored row](adr/ADR-001-revision-is-hash-of-stored-row.md)
* [ADR-002 Revisions handled in the client transport layer](adr/ADR-002-client-transport-layer.md)
* [ADR-003 Presence over the live channel, per server](adr/ADR-003-presence-per-server.md) (superseded by ADR-004)
* [ADR-004 Presence shared between servers over PostgreSQL NOTIFY](adr/ADR-004-presence-across-servers.md)
* [ADR-005 The save check of an item holds a lock shared by the servers of a PostgreSQL store](adr/ADR-005-item-lock-across-servers.md)

## Risks

| Risk | Mitigation |
|---|---|
| Two servers save the same item at the same moment | Since 2026-12-14 the check and the write hold an advisory lock shared by the servers of the PostgreSQL store (ADR-005). |
| The editor saves a view often (each change) | One extra read of one row per save. |
