# Plan 001: Live updates per project

| | |
|---|---|
| Status | Approved 2026-12-12 |
| PRD | [prd.md](prd.md) (approved 2026-12-12) |
| ADRs | [ADR-001](adr/ADR-001-project-rooms-as-delivery-unit.md), [ADR-002](adr/ADR-002-server-decides-attachment.md), [ADR-003](adr/ADR-003-reattach-on-runtime-start.md), [ADR-004](adr/ADR-004-requests-gated-by-attachment.md) |

This plan covers only the architecture. Exact message shapes, names and endpoints belong in `design.md`.

## 1. Current state

* `server/runtime/index.js` owns the socket.io server. On `connection` it checks the JWT and stores `userId`, `userGroups` and `isAuthenticated` on the socket, then registers the request handlers.
* Outgoing live data goes three ways:
  * **To everyone (`io.emit`):** device status, script console, script commands, project changed, heartbeat. Tag values also go to everyone when `broadcastAll` is on.
  * **To every socket, filtered per socket:** tag values (by tag subscription when `broadcastAll` is off) and alarms status (by user permission).
  * **Emitted directly by other modules:** `scheduler-service.js` (scheduler state, and tag values that skip the subscription filter) and `recipe-service.js` (recipe progress).
* There is one running project per process. Its name is `prjstorage.getCurrent().project` and its id comes from `prjstorage.getProjectId(name)`. A project switch (open, create-and-open, storage switch) always goes through `runtime.restart()`, which is `stop()` followed by `start()`.
* Project access is checked by `api/project-permission.canAccessProject(userPermission, projectPermission, isAdmin)`. The REST API uses it today, but the socket layer doesn't.
* The client (`hmi.service.ts`) has a single socket and no idea which project it is on. `PROJECT_CHANGED` triggers a reload, or a reload prompt in the editor.

## 2. Target architecture

```
                 ┌──────────────────────── runtime/index.js ────────────────────────┐
  browser ──ws──▶│ connection: JWT check ─▶ liveChannel.attach(socket)               │
                 │ request handlers ─▶ liveChannel.requireAttached(socket) ─▶ action │
                 └────────────────────────────┬─────────────────────────────────────┘
                                              │
                 ┌──────────── runtime/live/  (new: live channel) ──────────────────┐
                 │ attach / detach / reattachAll(projectId)                          │
                 │ emitToProject(pid, event, data)       room 'project:<pid>'        │
                 │ forEachSocketInProject(pid, fn)       per-socket filtered sends   │
                 │ emitToAll(event, data)                heartbeat only              │
                 │ countByProject()                      admin endpoint (FR-10)      │
                 └────────────▲───────────────────▲───────────────────▲─────────────┘
                              │                   │                   │
                devices / alarms / scripts   scheduler-service   recipe-service
                (via runtime/index.js)       (runtime.live...)   (runtime.live...)
```

### Components

| Component | Responsibility | Change |
|---|---|---|
| **Live channel** (`server/runtime/live/`, new) | The only place that knows about rooms. Attaches a socket to its project room after the permission check, re-attaches every socket when the running project changes, and sends to one project's room, to each socket of a room (for per-socket filters) or to everyone (heartbeat). It also counts the connections per project. | New |
| `runtime/index.js` | Calls `attach` on connection. Every `io.emit` and `io.sockets.sockets` loop becomes a live channel call for the running project's id. The request handlers check the attachment. `start()` calls `reattachAll` once the project is loaded. | Changed |
| `scheduler-service.js`, `recipe-service.js` | Send through the live channel to the running project instead of `runtime.io.emit`. The scheduler's tag value updates go through the same path as other tag values, so the subscription filter applies. | Changed |
| `api/project-permission.js` | Reused unchanged for the socket check. | — |
| Admin endpoint (FR-10) | Admin only. Returns the live channel's count per project. | New, small |
| Client `hmi.service.ts` | Handles the new "attached / no access" message: stores the current project, reloads when it differs from the last one, and shows the no-access state. Passes the project named in `PROJECT_CHANGED` along. | Changed |
| Client UI | A "no access to the running project" message in views and the editor, plus i18n keys. | Changed |

### Flows

1. **Connect (FR-1, FR-2, FR-6).** The JWT is checked as today. The live channel resolves the running project (id, name, permission) and the socket's permission (the existing `getSocketPermission`), then runs `canAccessProject`.
   * Allowed: the socket joins `project:<id>`, `socket.projectId` is set, and the client is told the project.
   * Denied: the socket stays connected with no room, and the client gets "no access" with the project name.
   * With security off, every socket is allowed.
2. **Send (FR-3, FR-4, FR-7, FR-9).** Producers name the project; while there is one running project, that is always its id. Broadcasts go to the room. Per-socket filtered sends (tag subscriptions, alarm permissions) iterate only the sockets of the room. The heartbeat goes to everyone. `PROJECT_CHANGED` goes to the room and carries the project name.
3. **Project switch (FR-5).** `runtime.start()` finishes loading the project, then calls `reattachAll(newProjectId)`. Every socket leaves its room and runs the connect check again against the new project, and every client is told the result. Clients that end up on a different project reload it, as `PROJECT_CHANGED` does today.
4. **Request (FR-8).** Handlers that act on project data or devices (values get/set, device status, device property, browse, history, tags request/subscribe, device enable, recipe cancel) refuse when `socket.projectId` isn't set. They then run their existing authorization (write/admin) unchanged.
5. **Count (FR-10).** The admin endpoint returns `{ project, connections }` for each room with sockets, plus the number of sockets with no project.

## 3. Phase 3 readiness

Every send takes a project id, and the attachment is kept on the socket, so phase 3 (several projects running at once) can:

* let a client ask for a project when it connects. The live channel already runs the same permission check for any project id.
* call `emitToProject(pid, …)` with the id of the producing project runtime instead of the running one.

Neither the rooms nor the client contract needs to change for that.

## 4. Security

* **Default deny.** A socket without an attachment gets no project data and can't make project requests.
* The permission rule is the REST one (`canAccessProject`), so the socket and REST checks can't drift apart.
* **Guests** (no login, `secureOnlyEditor`) are checked with their guest permission. Projects without a permission set, including the default project, stay open to them as today. Restricted projects become closed to them, which is the intended fix. *(Amended by ADR-005, 2026-12-13: with `secureOnlyEditor` the views are open to everyone.)*
* Permission changes take effect at the next connection or the next project switch (PRD decision 2).

## 5. Compatibility

* With security off, or with an unrestricted project, users see the same behaviour as today.
* `PROJECT_CHANGED` keeps its name and its `tables` field and gains a project field. Older clients ignore the extra field.
* Older clients don't know the new attach message. They still get data when access is allowed, and nothing when it is denied (the same as a restricted REST call).
* External socket.io integrations (Node-RED nodes, custom clients) go through the same connect flow. On an unrestricted project nothing changes for them.

## 6. Test strategy

* **Unit tests for the live channel:** attach allowed and denied, security off, admin, a guest on an unrestricted and a restricted project, `reattachAll` moving and denying sockets, `countByProject`.
* **Integration tests with a real socket.io server and clients**, extending `test/integration/*Sessions*` and `deviceTagsSubscribe`: no data reaches a denied socket (AC-1), values reach allowed sockets (AC-2), `PROJECT_CHANGED` carries the project (AC-3), a switch re-attaches (AC-4), security off (AC-5), the subscription filter still applies inside a room (AC-6), requests are refused when not attached (AC-7), the heartbeat reaches everyone (AC-8), and the admin count (AC-9).
* Existing tests whose dependency maps load `runtime/index.js` get a live channel stub where they need one, or use the real module.
* The full server suite and the client build, lint and tests (AC-10).
* A manual check with two browsers and two users: one restricted, plus a project switch.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Some `io.emit` call is missed and leaks data to denied sockets | Grep-based task for every emitter (runtime, scheduler, recipes). A test asserts that a denied socket receives nothing during a full device, alarms and scheduler cycle. |
| A race between `start()` and sockets connecting during a restart | `attach` resolves the running project when it is called, and `reattachAll` runs after start, so every socket is checked against the final project. |
| Async permission lookup on connect delays the first data | A single store lookup. The client already asks for values after connecting. |
| The client reloads in a loop | It reloads only when the project it is told about differs from the one it last stored. |

## 8. Traceability

| FR | Component / flow |
|---|---|
| FR-1 | Live channel `attach`, flow 1 |
| FR-2 | Live channel `attach` with `canAccessProject`, client no-access UI |
| FR-3 | `emitToProject` and `forEachSocketInProject` in runtime, scheduler and recipes, flow 2 |
| FR-4 | `PROJECT_CHANGED` sent to the room with the project name, client handler |
| FR-5 | `reattachAll` from `runtime.start()`, flow 3 |
| FR-6 | `attach` treats security off as allowed |
| FR-7 | Per-socket filters inside the room |
| FR-8 | `requireAttached` in the request handlers, flow 4 |
| FR-9 | `emitToAll` for the heartbeat |
| FR-10 | `countByProject` and the admin endpoint, flow 5 |
