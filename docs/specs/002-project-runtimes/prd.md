# PRD 002: Several projects running at once

| | |
|---|---|
| Status | Approved 2026-12-12 (blanket approval of phases 3 to 5) |
| Roadmap | Phase 3 of [Architecture and roadmap](../../Architecture.md) ("project runtime") |
| Date | 2026-12-12 |

## 1. Problem

A main server runs one project at a time: the project opened in the editor (`settings.storage.project`). The store holds several projects, but only the open one reads its devices, records history and sends live values. A plant split into several projects therefore needs one FUXA process per project. A gateway reads the devices of every project, but the main server uses only the values of the open project (phase 1 limit).

## 2. Goal

One main server keeps several projects of the store running at the same time. Each running project reads its own devices (directly or through its gateways), records its own history and sends its live values only to the users of that project. Operators open the views of any running project they may access.

## 3. Users

| User | Need |
|---|---|
| Administrator | Chooses which projects run, in addition to the open one, and sees their state |
| Operator | Opens the views of a running project and sees its live values and history |
| Engineer | Saves a device of a running project and sees it applied without a restart |
| Gateway | Its values are used for every project that runs, not only the open one |

## 4. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | The administrator lists the projects that run in addition to the open project. The list is a setting; it is applied at start and whenever the settings are saved. |
| FR-2 | Each running project reads the enabled devices of its own definition, with the same drivers as the open project, including gateway devices of that project. |
| FR-3 | Each running project records history (DAQ) for its own tags, separated from the other projects the same way as today (per-project history scope). |
| FR-4 | A browser opens a view of a running project by naming the project. It receives that project's values and device status only, if its user may access the project. A browser that names a project which doesn't run, or that it may not access, is told why and receives nothing. |
| FR-5 | Inside a running project, a browser reads and writes tags, subscribes to tags and queries history, with the same permission checks as for the open project. |
| FR-6 | A device saved, removed or changed by another instance in a running project is applied to that project without restarting the others. |
| FR-7 | The administrator sees the running projects: name, id, state and number of devices. |
| FR-8 | The open project keeps working exactly as today; a browser that names no project works on the open project. |
| FR-9 | A project is never run twice: the open project is ignored in the list, and unknown names are reported and skipped. |

## 5. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1, FR-7) | **Given** projects A (open) and B in the store and `runtimeProjects: ['B']`. **When** the server starts. **Then** the list of running projects shows A (open) and B (running). |
| AC-2 (FR-2, FR-4) | **Given** B runs with a device D. **When** D reports a value and a browser attached to B is connected. **Then** that browser receives the value, and browsers attached to A don't. |
| AC-3 (FR-4) | **Given** B runs and is restricted to group G. **When** a user outside G opens a view of B. **Then** it receives `project-access` denied (`forbidden`) and no values. |
| AC-4 (FR-4) | **Given** project C is not running. **When** a browser names C. **Then** it receives `project-access` denied (`not-running`). |
| AC-5 (FR-5) | **Given** a browser attached to B. **When** it writes a tag of D and asks for its history. **Then** the write reaches D of B, and the history comes from B's DAQ. |
| AC-6 (FR-6) | **Given** B runs. **When** a device of B is saved through the API. **Then** B reloads its devices and A is not restarted. |
| AC-7 (FR-3) | **Given** B runs with DAQ enabled. **When** B records a value. **Then** it is written with B's history scope, not A's. |
| AC-8 (FR-9) | **Given** `runtimeProjects: ['A', 'X']` where A is open and X unknown. **When** the server starts. **Then** A runs once, X is reported as unknown and not run. |
| AC-9 (FR-8) | **Given** a browser that names no project. **When** it connects. **Then** it is attached to the open project as in phase 2. |
| AC-10 (regression) | **Given** the server and client test suites. **When** they run. **Then** they pass (same pre-existing client failures). |

## 6. Non-goals

* Alarms, scripts, the scheduler, recipes, notifications and reports of the additional projects. They keep running only for the open project; this is a documented limit of phase 3.
* Editing an additional project's views with live values in the editor. The editor stays on the open project.
* Changing which project the editor opens, or the project switch itself.
* Several main servers (phase 5).

## 7. Decisions

1. The list of running projects is a setting (`runtimeProjects`), not a project flag, so it is per server: in phase 5 different servers can run different projects.
2. Browsers choose the project in the page URL (`?project=<name>`), so a view of a project can be bookmarked.
