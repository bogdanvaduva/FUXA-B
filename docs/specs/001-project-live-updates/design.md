# Design 001: Live updates per project

| | |
|---|---|
| Status | Approved 2026-12-12 |
| Plan | [plan.md](plan.md) (approved 2026-12-12), ADR-001 to ADR-004 (accepted) |
| Data model | [data-model.md](data-model.md) |

## 1. Live channel module: `server/runtime/live/index.js`

A CommonJS module, created per runtime the way `gateway/hub` is (`create()` returns a `LiveChannel`), and exposed as `runtime.live`.

### 1.1 API

```js
const live = require('./live').create();

live.init({
    io,                    // socket.io Server
    logger,
    isSecure: () => boolean,                  // settings.secureEnabled
    socketPermission: (socket) => permission, // runtime/index.js getSocketPermission
    isAdmin: (socket) => boolean,             // !secure || haveAdminPermission(socket.userGroups) || socket.userId === 'admin'
    projectSource: async () => ({ id, name }),          // the running project, see 1.4
    projectPermission: async (name) => permission|null, // prjstorage.getProjectPermission
});

live.attach(socket)            // Promise<ProjectAccess>; also stores socket.liveReady
live.whenAttached(socket)      // Promise<boolean>: waits for socket.liveReady, then !!socket.projectRoom
live.reattachAll()             // Promise<void>: refresh the running project, re-run attach for every socket
live.runningProject()          // { id, name } | null (cached)
live.emitToProject(id, event, data)
live.emitToRunning(event, data)                 // emitToProject(runningProject().id, ...)
live.forEachSocketInProject(id, fn)             // fn(socket), each call isolated by try/catch
live.forEachSocketInRunning(fn)
live.emitToAll(event, data)                     // heartbeat only
live.countByProject()                           // see data-model §4
live.close()
```

### 1.2 Rooms

* Room name: `project:<id>`, where `<id>` is the numeric project id from the store.
* A socket is in at most one `project:*` room. `socket.projectRoom` holds that room name, or `null`.
* `emitToProject(id, …)` with `id === null` or `undefined` sends nothing.

### 1.3 `attach(socket)`

1. Leave the current `socket.projectRoom`, if any, and set `socket.projectRoom = null` and `socket.projectId = null`.
2. Get the running project: use the cached `runningProject()`, or call `projectSource()` if the cache is empty.
   * If that fails or returns no id: with security off, join `project:none` (FR-6 fallback; `emitToRunning` targets it too). With security on, deny with reason `unavailable`.
3. If security is off or `isAdmin(socket)`, grant access.
4. Otherwise read `projectPermission(name)` again, every time (PRD decision 2), and grant if `canAccessProject(socketPermission(socket), projectPermission, false)` returns true. If the permission lookup throws, deny with reason `unavailable`.
5. If access is granted: `socket.join('project:<id>')`, then set `socket.projectId = id` and `socket.projectRoom = 'project:<id>'`.
6. In every case, emit `project-access` (data-model §2.1) to this socket, and resolve with the same object.

`attach` never rejects. Errors are logged and end in a denial, or in the security-off fallback.

### 1.4 Running project and `reattachAll()`

* `projectSource` is set in `runtime/index.js`:
  ```js
  async () => {
      const current = prjstorage.getCurrent();
      const name = current ? current.project : '';
      const id = await prjstorage.getProjectId(name);
      return { id, name: name || 'default' };
  }
  ```
* `reattachAll()` clears the cache, calls `projectSource()` once, then runs `attach` for every connected socket in parallel. Results are logged as one line: `live: project '<name>' (<id>) attached N, denied M`.
* Called from `runtime.start()` right after `project.load()` resolves, before the scheduler and devices start. It never rejects; errors are logged.

### 1.5 Connection flow in `runtime/index.js`

```js
io.on('connection', async (socket) => {
    // ... existing JWT check (unchanged) ...
    socket.on('disconnect', ...);          // unchanged
    // register all handlers synchronously (unchanged order)
    live.attach(socket);                   // last: not awaited; handlers await whenAttached
});
```

Handlers are registered before `attach` resolves. Gated handlers `await live.whenAttached(socket)` first, so requests sent right after connecting (as the current client does) are served once the attachment is known and are not refused because of a race.

## 2. Producers: replacing every emitter

| Location | Now | After |
|---|---|---|
| `runtime/index.js` `updateDeviceValues` (`broadcastAll === false`) | loop `io.sockets.sockets` | `live.forEachSocketInRunning(socket => …same filter…)` |
| `runtime/index.js` `updateDeviceValues` (`broadcastAll` on) | `io.emit(DEVICE_VALUES)` | `live.emitToRunning(DEVICE_VALUES, …)` |
| `runtime/index.js` `updateDeviceStatus` | `io.emit(DEVICE_STATUS)` | `live.emitToRunning` |
| `runtime/index.js` `updateAlarmsStatus` (no socket) | loop `io.sockets.sockets` | `live.forEachSocketInRunning` |
| `runtime/index.js` `scriptConsoleOutput`, `scriptSendCommand` | `io.emit` | `live.emitToRunning` |
| `runtime/index.js` `onProjectStorageChange` → `PROJECT_CHANGED` | `io.emit(…, { tables })` | `live.emitToRunning(…, { tables, project: { id, name } })` |
| `runtime/index.js` heartbeat | `io.emit(ALIVE)` | `live.emitToAll(ALIVE)` |
| `scheduler-service.js` `SCHEDULER_ACTIVE`, `SCHEDULER_REMAINING`, `SCHEDULER_UPDATED` (≈20 calls) | `runtime.io.emit` | `runtime.live.emitToRunning` |
| `scheduler-service.js` `'device-values'` (3 calls) | `runtime.io.emit` to all, skipping the subscription filter | `runtime.emitDeviceValues({ id, values })`, which is the exported `updateDeviceValues`. Per plan §2 the subscription filter now applies; see risk R1 |
| `recipe-service.js` `_emitProgress` | `runtime.io.emit` | `runtime.live.emitToRunning` |

After the change, `grep -rn "io\.emit\|io\.sockets\.sockets" server/runtime` must return only lines in `runtime/live/` (checked by a test, §6).

Replies to one socket (`socket.emit` in request handlers) stay as they are.

## 3. Gated socket requests (ADR-004)

The helper in `runtime/index.js`:

```js
async function requireProject(socket) {
    return live.whenAttached(socket);
}
```

| Event | Gated | Refusal when the socket isn't attached |
|---|---|---|
| `device-status` (get) | yes | ignored |
| `device-property` | yes | ignored |
| `device-values` get | yes | ignored |
| `device-values` set | yes | `{ cmd: 'set-unauthorized', var }`, as for the existing write refusal |
| `device-browse`, `device-find-devices`, `device-node-attribute` | yes | ignored |
| `daq-query` | yes | `daq-error { gid, error: 'unauthorized' }` |
| `alarms-status` | yes | ignored |
| `host-interfaces` | no (not project data; admin only, unchanged) | — |
| `device-webapi-request`, `device-tags-request` | yes | ignored |
| `device-tags-subscribe` | the subscription is stored; `sendLastValue` is gated | ignored |
| `device-enable` | yes | ignored |
| `recipe:cancel-execution` | yes | ignored |

Refusals are logged at `warn`: `<event>: refused, socket not attached to a project (<userId or guest>)`. The existing write and admin checks run after the gate, unchanged.

## 4. Admin endpoint (FR-10)

* New router `server/api/live/index.js`, built like `api/gateways`, mounted in `api/index.js` right after `gatewaysApi`.
* `GET /api/live/connections`: admin only (same check as `/api/gateways`: 401 `unauthorized_error` otherwise). Response in data-model §4.

## 5. Client

### 5.1 `hmi.service.ts`

* Add to `IoEventTypes`: `PROJECT_ACCESS = 'project-access'`.
* New state: `currentProject: { id: number | null, name: string } | null = null`, and a public `onProjectAccess = new BehaviorSubject<ProjectAccess | null>(null)`.
* Handler for `project-access`:
  1. If `granted` and `currentProject` is set with a different `id`: call `onProjectChanged()`, the existing method (the editor prompts, views reload).
  2. Set `currentProject` and push to `onProjectAccess`.
  3. If not `granted`: show a persistent toastr error `msg.project-access-denied` with `{ name }`, or `msg.project-access-unavailable`, and keep its reference. If `granted`: clear that toast if it is shown.
* `PROJECT_CHANGED` handler: if `message.project` is present and its `id` differs from `currentProject.id`, ignore the message. Otherwise behave as today.
* Reconnection (`initSocket` again): keep `currentProject`, so a reconnect to the same project doesn't reload.

### 5.2 Model

`client/src/app/_models/hmi.ts` (or a new `_models/project-access.ts`) gets `ProjectAccess`, as in data-model §2.1.

### 5.3 i18n (`en.json`; other languages fall back to en)

```json
"msg.project-access-denied": "You have no access to the running project '{{name}}'. Live values are not shown.",
"msg.project-access-unavailable": "The running project could not be checked. Live values are not shown."
```

## 6. Tests

| Test file (new or extended) | Covers |
|---|---|
| `server/test/runtime/liveChannel.test.js` (new, unit, fake io and sockets) | attach granted, denied, admin, security off, unavailable (both modes), guest on an unrestricted and a restricted project, permission read fresh per attach, `reattachAll` moving and denying, `whenAttached`, `emitToProject(null)` sends nothing, `countByProject` |
| `server/test/integration/projectLiveUpdates.test.js` (new, real socket.io and browser client, same harness as `deviceTagsSubscribe`) | AC-1 to AC-9 |
| `server/test/integration/deviceTagsSubscribe.test.js`, `daqSocketSessions.test.js`, `server/test/authorization/daqResponseScope.test.js` | add `'./live'` (real module) and `getCurrent`, `getProjectId`, `getProjectPermission` to the `./project/prjstorage` stub; the existing assertions are unchanged |
| `server/test/runtime/noDirectEmit.test.js` (new) | the grep rule from §2 |
| scheduler test (extended, if one exists for set value; otherwise in the integration test) | R1: a scheduler set value reaches a socket subscribed to that tag in the running project and doesn't reach a denied socket |
| `client/test/project-access.test.cjs` (new, `node --test`) | `hmi.service` handler: reload on a different id, no reload on the same id, toast on denial and cleared on grant, `PROJECT_CHANGED` for another project ignored |

## 7. Docs

* `docs/Architecture.md`: phase 2 status → Done (at verify).
* New section "Live updates and project access" in `docs/Settings.md` (under Authentication): guests and restricted projects, the no-access message, `GET /api/live/connections`.
* `CHANGELOG.md` Unreleased → Added/Changed.

## 8. Risks specific to the design

| ID | Risk | Handling |
|---|---|---|
| R1 | Scheduler set and toggle values used to reach every client unfiltered; now only clients that subscribed to that tag get them | Clients subscribe to every tag a view shows, so visible tags still update. Covered by a test. If something that relies on the old broadcast shows up during implementation, stop and ask before changing the plan |
| R2 | `prjstorage.getCurrent()` is null while the storage is being switched | `attach` falls back as in §1.3 step 2; `reattachAll` runs after `project.load()`, when it is set |
| R3 | Old clients ignore `project-access` | Data still flows when access is granted (plan §5) |
