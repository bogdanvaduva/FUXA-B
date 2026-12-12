# Tasks 001: Live updates per project

| | |
|---|---|
| Status | Approved 2026-12-12 |
| Design | [design.md](design.md), [data-model.md](data-model.md) (approved 2026-12-12) |

Implement **one task at a time** (`TASK-NNN`), in order. Each task ends with its tests passing, the full server suite still green (1385 passing baseline, 0 failing), and one commit: `feat(live): … (TASK-NNN)`. Use the noreply author.

| Task | Title | Depends on | Estimate | FR / AC |
|---|---|---|---|---|
| TASK-001 | Live channel module | — | 3 h | FR-1, FR-2, FR-6, FR-9, FR-10 (core) |
| TASK-002 | Wire the live channel into the runtime | 001 | 2 h | FR-1, FR-2, FR-5 |
| TASK-003 | Send runtime updates to the project room | 002 | 2–3 h | FR-3, FR-4, FR-7, FR-9 |
| TASK-004 | Scheduler and recipe updates through the live channel | 003 | 2–3 h | FR-3, FR-7 |
| TASK-005 | Gate socket requests on attachment | 002 | 2–3 h | FR-8 |
| TASK-006 | Admin endpoint for connections per project | 001, 002 | 2 h | FR-10 |
| TASK-007 | End-to-end integration test AC-1 to AC-9 | 003–006 | 3–4 h | AC-1 … AC-9 |
| TASK-008 | Client: project access, reload and no-access message | 003 | 3–4 h | FR-2, FR-4, FR-5 |
| TASK-009 | Docs and changelog | 001–008 | 1–2 h | — |

Then: `/sdd-verify 001-project-live-updates` (AC-10 and the verify report).

---

## TASK-001: Live channel module

**Scope:** new `server/runtime/live/index.js` (design §1.1–1.4, data-model §1–3), new `server/test/runtime/liveChannel.test.js`. No other file changes.

**Acceptance criteria**

1. **Given** security on, a running project `{id: 3, name: 'a'}` with permission `{groups: 4}` and a socket with permission `4`. **When** `attach(socket)` runs. **Then** the socket is in room `project:3`, `socket.projectId === 3`, and it received `project-access {id: 3, name: 'a', granted: true}`.
2. **Given** the same project and a socket with permission `2`. **When** `attach` runs. **Then** the socket is in no `project:*` room, `projectId === null`, and it received `{granted: false, reason: 'forbidden'}`.
3. **Given** an admin socket, or security off. **When** `attach` runs on a restricted project. **Then** access is granted.
4. **Given** a guest socket (permission 0). **When** `attach` runs on a project with permission `null`. **Then** access is granted. On a project restricted to `{groups: 4}`, it is denied.
5. **Given** `projectSource` rejects. **When** `attach` runs. **Then** with security on it is denied with `unavailable`. With security off the socket is in `project:none`.
6. **Given** an attached socket whose project permission is then changed to exclude it. **When** `attach` runs again. **Then** it is denied, because the permission is read on every attach.
7. **Given** sockets attached to project 3. **When** `projectSource` now returns project 5 and `reattachAll()` runs. **Then** the allowed sockets are in `project:5` and not in `project:3`, the denied ones are in no room, and each received a new `project-access`.
8. **Given** an attach in progress. **When** `whenAttached(socket)` is awaited. **Then** it resolves after the attach, with `true` if access was granted and `false` if not.
9. **Given** sockets in `project:3`, and a socket in no room. **When** `emitToRunning('x', d)` or `forEachSocketInRunning(fn)` runs. **Then** only the `project:3` sockets get `x` or are passed to `fn`. `emitToProject(null, …)` sends nothing. `emitToAll` reaches all of them.
10. **Given** 3 sockets in `project:3` and 1 socket with no project. **When** `countByProject()` runs. **Then** it returns data-model §4 with `connections: 3`, `unattached: 1` and `total: 4`.
11. **Given** `fn` throws for one socket. **When** `forEachSocketInRunning(fn)` runs. **Then** the other sockets are still passed to `fn`, and the error is logged.

---

## TASK-002: Wire the live channel into the runtime

**Scope:** `server/runtime/index.js`:
* create and init `live` (design §1.4–1.5): `projectSource`, `projectPermission`, `socketPermission` (existing `getSocketPermission`) and `isAdmin`;
* `live.attach(socket)` at the end of `connection`;
* `live.reattachAll()` in `start()` after `project.load()`;
* expose `get live()` and `emitDeviceValues: updateDeviceValues`.

Update the dependency maps of `test/integration/deviceTagsSubscribe.test.js`, `test/integration/daqSocketSessions.test.js` and `test/authorization/daqResponseScope.test.js` with the real `./live` module and a `./project/prjstorage` stub that has `getCurrent`, `getProjectId` and `getProjectPermission`.

**Acceptance criteria**

1. **Given** the runtime started with project `p`. **When** a socket.io client connects with a valid token. **Then** it receives `project-access` for `p`.
2. **Given** connected clients. **When** `runtime.restart()` loads another project. **Then** each client receives a new `project-access` for the new project. Covered with a stubbed `project.load` in a test.
3. **Given** the three updated test files. **When** they run. **Then** they pass with their existing assertions unchanged.
4. **Given** the full server suite. **When** it runs. **Then** it shows 0 failing.

---

## TASK-003: Send runtime updates to the project room

**Scope:** `server/runtime/index.js` emitters (design §2, the `runtime/index.js` rows): device values (both modes), device status, alarms status, script console, script command, `PROJECT_CHANGED` with `project`, and the heartbeat through `emitToAll`.

**Acceptance criteria**

1. **Given** one granted socket and one denied socket. **When** a device value changes, with `broadcastAll` on and with it off (and the granted socket subscribed). **Then** only the granted socket receives `device-values`.
2. **Given** the same sockets. **When** device status, alarms status, script console and script command are produced. **Then** only the granted socket receives them.
3. **Given** a granted socket. **When** an external project change is applied. **Then** it receives `project-changed {tables, project: {id, name}}`.
4. **Given** the granted and the denied socket. **When** the heartbeat fires. **Then** both receive `heartbeat`.
5. **Given** a granted socket subscribed to T1 only, with `broadcastAll` off. **When** T2 changes. **Then** it doesn't receive T2 (AC-6, FR-7).
6. **Given** `grep -n "io\.emit\|io\.sockets\.sockets" server/runtime/index.js`. **When** it runs. **Then** there are no matches.

---

## TASK-004: Scheduler and recipe updates through the live channel

**Scope:** `server/runtime/scheduler/scheduler-service.js` (all `runtime.io.emit` calls; the 3 `'device-values'` calls go to `runtime.emitDeviceValues`) and `server/runtime/recipes/recipe-service.js` `_emitProgress`. New `server/test/runtime/noDirectEmit.test.js`.

**Acceptance criteria**

1. **Given** the scheduler emits `scheduler:event-active`, `scheduler:remaining-time` or `scheduler:updated`. **When** sockets are granted and denied. **Then** only the granted ones receive it.
2. **Given** a scheduler set-value action on tag T. **When** a granted socket is subscribed to T, another granted socket isn't (with `broadcastAll` off), and a third socket is denied. **Then** only the subscribed granted socket receives the value (risk R1).
3. **Given** recipe download or upload progress. **When** it is emitted. **Then** only granted sockets receive it.
4. **Given** `noDirectEmit.test.js`. **When** it scans `server/runtime/**/*.js`. **Then** `io.emit` and `io.sockets.sockets` appear only under `server/runtime/live/`.
5. **Given** the existing scheduler and recipe tests. **When** they run. **Then** they pass, with stubs given `live.emitToRunning` and `emitDeviceValues` where they used `io.emit`.

---

## TASK-005: Gate socket requests on attachment

**Scope:** `server/runtime/index.js` request handlers, per the design §3 table, with a `warn` log on each refusal.

**Acceptance criteria**

1. **Given** a denied socket. **When** it sends `device-values {cmd: 'set', var}`. **Then** it receives `{cmd: 'set-unauthorized', var}` and `devices.setDeviceValue` isn't called.
2. **Given** a denied socket. **When** it sends `daq-query {gid}`. **Then** it receives `daq-error {gid, error: 'unauthorized'}` and the DAQ store isn't queried.
3. **Given** a denied socket. **When** it sends `device-status get`, `device-values get`, `alarms-status`, `device-enable`, `recipe:cancel-execution`, a browse, `device-property`, a tags request or a webapi request. **Then** none of the underlying runtime calls is made.
4. **Given** a granted socket that sends a write or a query right after connecting, before `project-access` arrives. **When** the attach finishes. **Then** the request is served, without a race refusal.
5. **Given** a granted non-admin socket. **When** it sends an admin-only request. **Then** it is still refused by the existing admin check.
6. **Given** any socket. **When** it sends `host-interfaces`. **Then** the behaviour is unchanged.

---

## TASK-006: Admin endpoint for connections per project

**Scope:** new `server/api/live/index.js`, mounted in `server/api/index.js` after the gateways router. A test in `server/test/api/` (new file).

**Acceptance criteria**

1. **Given** an admin token. **When** it calls `GET /api/live/connections`. **Then** it gets 200 with the shape in data-model §4, using `live.countByProject()`.
2. **Given** a non-admin token. **When** it calls the endpoint. **Then** it gets 401 `unauthorized_error`.
3. **Given** security off. **When** the endpoint is called. **Then** it gets 200, as other admin endpoints do with security off.

---

## TASK-007: End-to-end integration test (AC-1 to AC-9)

**Scope:** new `server/test/integration/projectLiveUpdates.test.js`, using the `deviceTagsSubscribe` harness: a real socket.io server and browser clients, with the runtime loaded with the real `./live` module, stubs for the project store, and two users (one in the project's group, one not). Only fixes the test exposes may change other files; if one does, stop and report.

**Acceptance criteria:** one `it` per PRD AC-1 … AC-9, each named after its AC, all passing.

---

## TASK-008: Client: project access, reload and no-access message

**Scope:**
* `client/src/app/_services/hmi.service.ts` (design §5.1);
* the `ProjectAccess` model in `client/src/app/_models/hmi.ts`;
* `client/src/assets/i18n/en.json` (design §5.3);
* new `client/test/project-access.test.cjs` and its `package.json` script `test:project-access`.

**Acceptance criteria**

1. **Given** `currentProject` is null. **When** `project-access {id: 3, granted: true}` arrives. **Then** `currentProject.id === 3`, there is no reload, and no toast is shown.
2. **Given** `currentProject.id === 3`. **When** `project-access {id: 5, granted: true}` arrives. **Then** `onProjectChanged()` is called: the view reloads, and the editor shows the existing prompt.
3. **Given** `currentProject.id === 3`. **When** `project-access {id: 3, granted: true}` arrives again (a reconnect). **Then** there is no reload.
4. **Given** `project-access {granted: false, reason: 'forbidden', name: 'a'}`. **When** it arrives. **Then** a persistent error toast with `msg.project-access-denied` and `name` is shown. A later granted message closes it.
5. **Given** `currentProject.id === 3`. **When** `project-changed {project: {id: 5}}` arrives. **Then** it is ignored. **When** `project-changed` arrives without `project`, or with `id: 3`, **then** the behaviour is as today.
6. **Given** the client. **When** `npm run build`, `npx eslint` on the changed files and `node --test test/*.test.cjs` run. **Then** all pass.

---

## TASK-009: Docs and changelog

**Scope:**
* `docs/Settings.md`: a new "Live updates and project access" section (design §7).
* `CHANGELOG.md` Unreleased:
  * Added: project rooms, `project-access`, `GET /api/live/connections`.
  * Changed: guests lose live data from restricted projects; scheduler values are now filtered by subscription.
* `docs/Architecture.md`: phase 2 stays "In progress" until verify passes.

**Acceptance criteria**

1. **Given** the docs. **When** they are read. **Then** every user-visible behaviour change in the PRD is described: no-access message, guests on restricted projects, project switch reload, admin endpoint.
2. **Given** `mkdocs.yml`. **When** the links are checked. **Then** every link added in this task resolves to an existing file or anchor.
