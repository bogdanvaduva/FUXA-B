# Design 003: Editing together

| | |
|---|---|
| Status | Approved 2026-12-12 |

## 1. Server

### 1.1 `runtime/project/revisions.js`

* `sectionOf(cmd, value)` → `{ table, name, remove }` or `null`: the same table and name as `setProjectData` (views, devices, texts by `id`; alarms by `name`; general entries by `cmd`), `remove` for the `Del*` commands. `setProjectData` uses it, so there is one rule.
* `hash(text)` → 16 hex characters of `sha1`, `''` for `null`/`undefined`.
* `revisionOf(table, name, pid)` → hash of the stored row, `''` if none.
* `allRevisions(pid)` → `{ "<table>:<name>": rev }` for all tables except `devicesSecurity`.
* `withLock(key, fn, item)`: runs `fn` after the previous call with the same key (in-process); with `item = { pid, key }` and a store that has `withItemLock`, inside `withItemLock(item.pid, item.key, fn)` (ADR-005).

### 1.2 `POST /api/projectData`

Body `{ cmd, data, rev? }`. With `rev` a string:
1. `section = sectionOf(cmd, data)`, key `<pid>:<table>:<name>`.
2. Under `withLock(key)`: `current = revisionOf(...)`. Conflict when `current !== rev`, except for a delete when `current === ''`. Conflict → 409 `{ error: 'conflict', message, key, rev: current }`.
3. Save as today, then `{ key, rev: revisionOf(...) }` (200, JSON).

Without `rev`: as today, the answer is also `{ key, rev }`.

### 1.3 `GET /api/project/revisions`

Admin (like `POST /api/projectData`), `?projectId=` honoured. `{ revisions: { key: rev } }`.

### 1.4 Presence (`runtime/live/presence.js`)

* `create({ live, logger })`; `set(socket, viewId)`, `leave(socket, projectId)`, `list(projectId)`.
* Runtime: `socket.on('editor-presence', { viewId })` → only for an attached socket of the open project with admin permission; `socket.editingView = viewId || null`; send `editor-presence { editors }` to the room. On `disconnect`, send the list again if the socket was editing.
* `editors`: `[{ id: socket.id, user: socket.userId || 'guest', viewId }]`.

### 1.5 Presence across servers (amended 2026-12-14, ADR-004)

* `presence.create({ live, logger, publish, heartbeatMs = 10000, ttlMs = 30000 })`. `publish(message)` is `prjstorage.notifyPresence`, a no-op without PostgreSQL.
* PostgreSQL backend: `notifyPresence(message)` sends `pg_notify('fuxa_presence', { origin, schema, ...message })`. The change listener connection also runs `LISTEN fuxa_presence` and passes the messages (other origin, same schema) to its own callback, `listenPresence(callback(message, origin))`, and `{ type: 'ready' }` after every (re)connection. The project change callback `listen()` never receives presence. The project channel `fuxa_project` is unchanged, so older servers ignore presence.
* Messages: `editors { project, editors }` (the editors of this server on the project, at most 50, empty when the last one left); `request` (send your editors now); `bye` (this server stops).
* On `set`/`leave` the server publishes the project's editors. Every `heartbeatMs` it publishes again each project it has editors on, and drops the remote entries older than `ttlMs`. On `ready` it publishes its editors and sends `request`. On `request` it publishes its editors.
* `list(projectId)` = the local editors + the unexpired remote ones of that project; every remote change sends the list to the local project room.
* `prjstorage.onPresence(callback)` forwards `listenPresence` of the backend in use. Runtime: `prjstorage.onPresence((message, origin) => presence.onRemote(message, origin))`; `shutdown` calls `presence.stop()` (sends `bye`).

### 1.6 Save lock across servers (amended 2026-12-14, ADR-005)

* PostgreSQL backend: `withItemLock(pid, key, fn)` takes `pg_advisory_lock(hashtext('fuxa_item:<schema>:<pid>:<key>'))` (pid resolved to the active project when undefined) on a connection of `lockPool` (same options as the main pool, `max` 4, created on first use, closed by `close()`), runs `fn` (its queries go to the main pool), then unlocks; a connection that fails to unlock is destroyed.
* `prjstorage.withItemLock(pid, key, fn)` forwards to the backend, or runs `fn` (SQLite).
* `POST /api/projectData`: `revisions.withLock(..., save, { pid, key })`.

## 2. Client

* `_helpers/project-revisions.ts`: `revisionKey(cmd, data)` with the server's rule.
* `ResWebApiService`: `revisions: Map`; `getStorageProject` in the editor loads `/api/project/revisions` after the project; `setServerProjectData` adds `rev` when the map has the key, stores the answer's `rev`; the saves of one key are sent one after the other (`saving: Map<key, Promise>`), so a save made before the previous one of the same item answered carries that answer's `rev` (amendment 2026-12-17); on 409 shows `msg.project-save-conflict` (persistent, tap = reload) and rethrows.
* `HmiService`: `editorPresence: BehaviorSubject<EditorPresence[]>` (without the own socket), `reportEditing(viewId)` (resent on reconnect).
* `EditorComponent.onSelectView` → `reportEditing(view.id)`; `ngOnDestroy` → `reportEditing(null)`.
* `EditorViewsListComponent`: a `group` icon with the users as tooltip next to a view edited by others.

## 3. Data

* Revision key: `<table>:<name>` (e.g. `views:v_1a2b`, `general:layout`).
* Socket: client → server `editor-presence { viewId }`; server → client `editor-presence { editors: [{ id, user, viewId }] }`.
