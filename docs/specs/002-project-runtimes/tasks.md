# Tasks 002: Several projects running at once

| | |
|---|---|
| Status | Done 2026-12-12, see [verify-report.md](verify-report.md) |
| Design | [design.md](design.md), [data-model.md](data-model.md) |

One task at a time, one commit each (`feat(runtimes): … (TASK-NNN)`), the server suite green after each (baseline 1429 passing, 0 failing).

| Task | Title | Depends on | FR / AC |
|---|---|---|---|
| TASK-001 | Devices and DAQ factories, gateway proxy project id | — | FR-2, FR-3 |
| TASK-002 | ProjectRuntime | 001 | FR-2, FR-3, FR-6 |
| TASK-003 | Runtime manager and setting | 002 | FR-1, FR-7, FR-9 |
| TASK-004 | Live channel: requested project | — | FR-4, FR-8 |
| TASK-005 | Runtime wiring: start/stop, values, requests per scope | 003, 004 | FR-4, FR-5, FR-6, FR-8 |
| TASK-006 | REST: GET /api/runtimes, reload after save | 005 | FR-6, FR-7 |
| TASK-007 | Integration tests AC-1 to AC-9 | 005, 006 | AC-1 … AC-9 |
| TASK-008 | Client: `?project=` in views, REST and socket | 004 | FR-4 |
| TASK-009 | Docs and changelog | all | — |

## TASK-001
1. **Given** two instances from `devices.create()`. **When** one loads devices. **Then** the other has none.
2. **Given** two instances from `daqstorage.create()` initialized with different `storage.project`. **When** each adds a DAQ node. **Then** each keeps its own node list.
3. **Given** a gateway proxy whose context has `projectId: 4`. **When** it connects. **Then** it subscribes to `(4, device id)`, without asking the hub for the active project.
4. **Given** the existing suites. **When** they run. **Then** they pass unchanged.

## TASK-002
1. **Given** project `{4, 'b'}` with device D. **When** `start()`. **Then** D is created with a context whose `projectId` is 4 and `settings.storage.project` is `'b'`, and the state is `running`.
2. **Given** a running project runtime. **When** its events emit `device-value:changed` / `device-status:changed`. **Then** `sendValues(4, event)` / `sendStatus(4, event)` are called.
3. **Given** `readProject` rejects. **When** `start()`. **Then** the state is `error` with the message, and `start()` doesn't reject.
4. **Given** a running runtime. **When** `reload()`. **Then** devices are stopped and started again with the new definition.

## TASK-003
1. **Given** open project A and `runtimeProjects: ['B', 'A', 'B', 'X']`. **When** `reconcile()`. **Then** one runtime for B runs, A is skipped, X is listed `unknown`.
2. **Given** B and C running. **When** the setting becomes `['C']` and `reconcile()` runs. **Then** B is stopped and removed, C keeps running.
3. **Given** runtimes. **When** `stopAll()`. **Then** every one is stopped.

## TASK-004
1. **Given** a socket with `project=b`, and `resolveProject('b')` → `{4,'b'}` and the user allowed. **When** attach. **Then** it joins `project:4`.
2. **Given** `resolveProject` → `null`. **When** attach. **Then** `{granted: false, reason: 'not-running', name: 'b'}`.
3. **Given** no requested project. **When** attach. **Then** phase 2 behaviour.

## TASK-005
1. **Given** a socket attached to B. **When** it sends `device-values` set. **Then** B's devices `setDeviceValue` is called, not the open project's.
2. **Given** a socket attached to B. **When** it sends `daq-query`. **Then** B's DAQ answers.
3. **Given** a socket attached to B. **When** it sends `device-browse`. **Then** it is ignored with a warn.
4. **Given** the runtime restarts. **When** start runs. **Then** the project runtimes are reconciled before the sockets are reattached.

## TASK-006
1. **Given** an admin. **When** `GET /api/runtimes`. **Then** data-model §3. A non-admin gets 401.
2. **Given** B runs. **When** `POST /api/projectData?projectId=b`. **Then** `reloadProject(4)` is called and `runtime.update` is not.

## TASK-007
AC-1 to AC-9 of the PRD in `test/integration/projectRuntimes.test.js`.

## TASK-008
1. **Given** URL `/home?project=b`. **When** the app loads. **Then** `/api/project` is requested with `projectId=b` and the socket query has `project=b`.
2. **Given** URL `/editor?project=b`. **Then** no project name is used.

## TASK-009
`docs/HowTo-Project-Runtimes.md` (new, in `mkdocs.yml`), `docs/Settings.md` (`runtimeProjects`), `docs/Architecture.md` (phase 3 Done, limits), `docs/HowTo-Gateway.md` (phase 1 limit removed), `CHANGELOG.md`.
