# Verify report 002: Several projects running at once

| | |
|---|---|
| Gate | **Green** |
| Date | 2026-12-12 |
| Spec | [prd.md](prd.md), [design.md](design.md), [tasks.md](tasks.md) |

## 1. Test runs

| Suite | Result |
|---|---|
| Server (mocha, all of `server/test`) | 1473 passing, 66 pending, 0 failing (baseline before phase 3: 1429) |
| Client (`node --test test/*.test.cjs`) | 152 tests, 136 pass, 16 fail: the same 16 as before phase 2 and 3 (12 need Playwright Chromium, 4 in widget-shared-tag-bindings) |
| Client lint (changed files) | 0 problems |
| Client production build | OK (committed as "Build") |
| Smoke on a real server | See §3 |

## 2. Acceptance criteria

| AC | Evidence |
|---|---|
| AC-1 | `test/integration/projectRuntimes.test.js` AC-1; `test/api/liveApi.test.js` (`GET /api/runtimes`); smoke §3 |
| AC-2 | `projectRuntimes.test.js` AC-2 (value and status of a device of B reach B's browser only) |
| AC-3 | `projectRuntimes.test.js` AC-3; `test/runtime/liveChannel.test.js` "denies a socket outside the permission of the project it names" |
| AC-4 | `projectRuntimes.test.js` AC-4; `liveChannel.test.js` "tells a socket that the project it names does not run"; smoke §3 |
| AC-5 | `projectRuntimes.test.js` AC-5; `test/integration/runtimeScopes.test.js` (write, history, subscription) |
| AC-6 | `projectRuntimes.test.js` AC-6; `test/storage/projectScope.test.js` (API save reloads the project runtime); `runtimeScopes.test.js` (change of another project from another instance) |
| AC-7 | `projectRuntimes.test.js` AC-7; `test/runtime/projectRuntime.test.js` (DAQ settings of the project); `test/runtime/runtimeFactories.test.js` |
| AC-8 | `projectRuntimes.test.js` AC-8; `test/runtime/projectRuntimeManager.test.js` |
| AC-9 | `projectRuntimes.test.js` AC-9; `liveChannel.test.js` "a socket that names the open project, or none" |
| AC-10 | §1 |

## 3. Smoke on a real server

Server started from `server/main.js` in a temporary user folder, security off:

1. `POST /api/projects {name: 'line2'}`, a device saved in `line2` with `?projectId=line2`, `default` opened again.
2. Restart with `runtimeProjects: ['line2']`: the log shows `[project 'line2'] project runtime started (1 devices)`, and `GET /api/runtimes` returns `{"open":{"id":1,"name":"default"},"projects":[{"id":2,"name":"line2","state":"running","devices":1,"error":null}]}`.
3. socket.io browser client with `project=line2`: `project-access {id: 2, name: 'line2', granted: true}`; with `project=nope`: `not-running`; without a project: the open project. A `device-values` request of the `line2` browser is answered to it, nothing reaches the browser of the open project.

## 4. Differences from the design

* **External changes of other projects (design §1.5).** The design reloaded every project runtime on any external change. The PostgreSQL listener used to drop the changes of other projects, so a project runtime never heard of them. It now forwards them as `otherProjects`, and the runtime reloads only those project runtimes (and resends the gateway configuration, which also fixes a phase 1 gap). A change of the open project that lists its project id doesn't reload the others; a change without project ids (older versions) reloads all.
* **`POST /api/projectData`** reloads a project runtime only for device commands (`set-device`, `del-device`); other sections don't concern devices.
* **Test fix commit.** A factory test opened real SQLite files in a folder it deleted at once, which failed one full run out of five; the tests now stub SQLite.

## 5. Risks and limits

* Alarms, scripts, scheduler, recipes, notifications and reports run only for the open project (ADR-002). Documented in `docs/HowTo-Project-Runtimes.md` and `docs/Architecture.md`.
* The SQLite current-values file (`currentTagReadings.db`) is shared by all projects of a process, keyed by tag id. Tag ids are generated UUIDs, so they don't collide in practice; a project copied with the same tag ids running next to its original would share restored values.
* Driver modules with module-level state were not audited one by one; each device already gets its own driver instance. The gateway proxy, the main path for remote plants, is tested with a project runtime.
