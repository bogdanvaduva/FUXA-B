# Plan 002: Several projects running at once

| | |
|---|---|
| Status | Approved 2026-12-12 |
| PRD | [prd.md](prd.md) |

## 1. Today

`runtime/index.js` holds module singletons: `project` (data of the open project), `devices` (device managers), `daqstorage`, `alarms`, `scripts`, `scheduler`, ... Each module keeps its state in module variables, so it can exist once per process. The live channel (phase 2) already labels every message with a project room `project:<id>`, and the gateway hub already keys values by `(project id, device id)`.

## 2. Architecture

```
runtime (open project)                       project runtimes (additional projects)
  project, devices, daqstorage,               ProjectRuntime 'B'      ProjectRuntime 'C'
  alarms, scripts, scheduler, ...               devices (own instance)  devices
          │                                     daq (own instance,      daq
          │                                          B history scope)
          └──────────────┬──────────────────────────┬───────────────────────┘
                         ▼                          ▼
             live channel: room project:<A>   room project:<B> ...
                         ▲
             browsers: ?project=B -> attach to B (permission of B)
```

* **ProjectRuntime** (new, `runtime/project-runtime`): one per additional project. It reads the project definition from the store (`project.readProject(pid)`), and owns an instance of the devices manager and of the DAQ storage, with a context object that has the same shape as the runtime the drivers already use (`logger`, `settings`, `events`, `plugins`, `project`, `daqStorage`, `gatewayHub`). Its values and status go to its project room.
* **Runtime manager** (new, `runtime/project-runtime/manager.js`): starts, stops and reloads the project runtimes from `settings.runtimeProjects`, answers "which runtime serves project id X", and lists them (`GET /api/runtimes`).
* **Factories**: `devices` and `daqstorage` become factories (`create()`), the module export stays the instance of the open project, so the 40 existing callers don't change.
* **Live channel**: a socket may name a project at connection (`project` in the handshake query). It is attached to that project's room if a runtime runs it and its user may access it; `project-access` tells the result (`not-running` is a new reason).
* **Socket requests**: tag read/write, subscription and history queries are served by the runtime of the socket's project. Editor requests (browse, device property, ...) stay on the open project.
* **Client**: the views read `?project=<name>` once; the project REST calls and the socket add it.

## 3. ADRs

* [ADR-001 Factories instead of module singletons](adr/ADR-001-factories-for-devices-and-daq.md)
* [ADR-002 Only devices and DAQ run per project in phase 3](adr/ADR-002-scope-devices-and-daq.md)
* [ADR-003 The browser names the project, the server decides](adr/ADR-003-browser-names-project.md)

## 4. Risks

| Risk | Mitigation |
|---|---|
| A driver module keeps global state and breaks with two instances | Drivers are already created once per device; the device manager only adds a second list. The gateway proxy, the main path for remote plants, is covered by tests. |
| SQLite DAQ of two projects in one process | Files are already separated by the per-project prefix (`p_<name>_`). The current-values file is shared, keyed by tag id (UUID). |
| A project runtime fails to start | It is reported in the list with state `error`; the open project is not affected. |
