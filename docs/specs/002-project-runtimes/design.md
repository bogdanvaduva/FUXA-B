# Design 002: Several projects running at once

| | |
|---|---|
| Status | Approved 2026-12-12 |
| Plan | [plan.md](plan.md), ADR-001 to ADR-003 |

## 1. Server

### 1.1 Factories (ADR-001)

* `runtime/devices/index.js`: the module body moves into `function create()`, which returns the manager object (`init`, `start`, `stop`, `load`, `getDevicesValues`, `setDeviceValue`, ...). `module.exports = create(); module.exports.create = create;`
* `runtime/storage/daqstorage.js`: same pattern, `create()` returns `{ init, reset, addDaqNode, getNodeValues, getNodesValues, checkRetention, getCurrentStorageFnc, getSqlNodes, querySql, queryTables, PROJECT_DB_ID, PROJECT_PG_ID }`.

### 1.2 Gateway proxy

`runtime/devices/gatewayproxy`: the project id is `runtime.projectId` when the context has one (project runtime), else `hub.getActiveProjectId()` as today.

### 1.3 ProjectRuntime (`runtime/project-runtime/index.js`)

```js
create({ project: { id, name }, runtime, readProject, devicesFactory, daqFactory, sendValues, sendStatus })
```

* `context`: the object the drivers receive as `runtime`:
  `{ projectId, projectName, logger, settings, events, plugins, gatewayHub, project, daqStorage, devices }`
  * `settings`: `Object.create(runtime.settings)` with `storage` = `{ ...runtime.settings.storage, project: name }`, so the DAQ history scope (`project-scope.js`) is this project's.
  * `events`: a new `Events.create()`. `device-value:changed` goes to `sendValues(projectId, event)`, `device-status:changed` to `sendStatus(projectId, event)`.
  * `project`: `{ getDevices, getServer, getDeviceProperty }` over the data read with `readProject(id)`; `getDeviceProperty` reads the device security of project `id` (`prjstorage.getSection(DEVICESSECURITY, name, id)`).
* `start()`: read the project, `daqStorage.init(...)`, `devices.init(context)`, `devices.start()`. State `starting` → `running`, or `error` with the message.
* `reload()`: `devices.stop()`, read the project again, `devices.start()`. Runs one at a time.
* `stop()`: `devices.stop()`, state `stopped`.
* `info()`: data-model §2.

### 1.4 Runtime manager (`runtime/project-runtime/manager.js`)

```js
create({ runtime, listProjects, getProjectId, openProject, factory })
```

* `reconcile()`: reads `settings.runtimeProjects` (array of names, default `[]`), drops duplicates and the open project, starts a runtime for each known name and stops the runtimes no longer listed. Unknown names are logged once (`warn`) and listed with state `unknown`.
* `stopAll()`, `get(projectId)`, `has(projectId)`, `findByName(name)`, `reloadProject(projectId)`, `reloadAll()`, `list()`.

### 1.5 Runtime wiring (`runtime/index.js`)

* `start()`: after `project.load()` and before `live.reattachAll()`, `await projectRuntimes.reconcile()`, so the live channel can attach sockets to them.
* `stop()`: `projectRuntimes.stopAll()`.
* `_applyExternalChange()`: also `projectRuntimes.reloadAll()`; the change doesn't say which project.
* `sendDeviceValues(event)` becomes `sendDeviceValuesTo(projectId, event)`; `projectId` `undefined` means the open project. `emitDeviceValues` keeps its signature.
* `scopeOf(socket)`: `{ open: true, devices, daqStorage }` when `socket.projectId` is the open project (or `null` with security off), else `{ open: false, devices, daqStorage, projectId }` of the project runtime, or `null`.
* Requests served per scope: `device-status` get, `device-values` get and set, `daq-query`, `device-tags-subscribe` with `sendLastValue`. The editor requests (`device-property`, `device-browse`, `device-find-devices`, `device-node-attribute`, `device-webapi-request`, `device-tags-request`, `device-enable`, `alarms-status`, `recipe:cancel-execution`) need the open project (`requireOpenProject`), otherwise they are ignored with a `warn`.
* Exports: `get projectRuntimes()`.

### 1.6 Live channel

New init options:

* `requestedProject(socket)`: the project name the socket asked for, from `socket.handshake.query.project` (empty → `null`).
* `resolveProject(name)`: async, `{ id, name }` of a running project runtime with that name, the open project if the name is the open one, else `null`.

`_attach`: when a name is requested, the project is `resolveProject(name)`; `null` → `{ id: null, name, granted: false, reason: 'not-running' }`. The permission check is the one of phase 2, on that project. `reattachAll()` reattaches every socket, so sockets on a project runtime that stopped get `not-running`. `countByProject()` names every project it knows (`projectName(id)` option).

### 1.7 REST

`GET /api/runtimes` (admin, like `/api/live/connections`): data-model §3. 401 `unauthorized_error` otherwise.

`POST /api/project` and `POST /api/projectData` with `?projectId=` of a project that runs: after the save, `runtime.projectRuntimes.reloadProject(pid)`.

### 1.8 Settings

`settings.default.js`: `runtimeProjects: []`, version 1.5.

## 2. Client

* `client/src/app/_helpers/runtime-project.ts`: `RuntimeProject.name()` reads `project` from `location.search` once; `null` in the editor (`/editor`) and when empty.
* `reswebapi.service.ts`: `getStorageProject` and `getStorageView` add the `projectId` parameter when a name is set.
* `hmi.service.ts`: the socket query adds `project` when a name is set. `msg.project-access-not-running` message for the new reason.

## 3. Tests

* `test/runtime/devicesFactory.test.js`, `test/runtime/daqFactory.test.js`: two instances don't share state.
* `test/runtime/projectRuntime.test.js`: context, values/status forwarding, reload, error state.
* `test/runtime/projectRuntimeManager.test.js`: reconcile, unknown names, open project skipped.
* `test/runtime/liveChannel.test.js`: requested project, `not-running`.
* `test/integration/projectRuntimes.test.js`: AC-1 to AC-9 with the live runtime harness.
* `client/test/runtime-project.test.cjs`.
