# PRD 001: Live updates per project

| | |
|---|---|
| Status | Approved 2026-12-12, with the proposed answers to the open questions |
| Roadmap | Phase 2 of [Architecture and roadmap](../../Architecture.md) ("socket rooms per project") |
| Date | 2026-12-12 |

## 1. Problem

FUXA-B keeps several projects in one store, and each project can be restricted to some user groups or roles. The live channel between the server and the browsers, however, ignores projects:

* Every connected browser receives every live update: tag values, device status, alarms status, scheduler state, script console output and script commands. This happens even when the user has no access to the running project.
* "Project changed" notifications go to every browser. Nobody can tell which project changed.
* When an administrator opens another project, the browsers aren't told which project is now running. They keep a stale editor or view until they reload.

This blocks the target SCADA use: several users on one server, each seeing only the projects they may access. It also blocks phase 3, where several projects run at the same time and each project's updates must reach only its own users.

## 2. Goal

Every live update belongs to a project. A browser receives a project's updates only if its user may access that project and the browser is working on that project.

## 3. Users

| User | Need |
|---|---|
| Operator (view) | Sees the live values and alarms of the project they work on, and nothing from projects they may not access |
| Engineer (editor) | Is told when the project they are editing is changed elsewhere, but not when another project changes |
| Administrator | Opens another project and expects every connected browser to follow, or to be told that it lost access |
| Integrator (API, scripts) | Existing integrations keep working without changes |

## 4. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | Every browser connection is attached to exactly one project: the running project. |
| FR-2 | A connection is attached to a project only if its user may access that project, using the same rule as the existing project permissions; administrators always may. A connection that may not access the running project receives no live data from it. It is told why, and the browser shows a clear message instead of an empty or frozen page. |
| FR-3 | Tag values, device status, alarms status, scheduler state, script console output and script commands reach only connections attached to the project that produced them. |
| FR-4 | A "project changed" notification reaches only connections attached to the changed project, and it names that project. The existing reload behaviour of the editor and views is kept for those connections. |
| FR-5 | When the running project changes (an administrator opens another project, or another instance switches the shared store), every connection is moved to the new project if its user may access it. Every connection is told the new project. Connections whose user may not access the new project get the message from FR-2. |
| FR-6 | When security is disabled, every connection is attached to the running project; behaviour then matches today, apart from the project name added to notifications. |
| FR-7 | The existing per-tag subscription filter (only the tags a browser asked for) and the per-user alarm filtering keep working inside a project. |
| FR-8 | Requests a browser makes over the live channel (read a device property, browse a device, query history, write a tag) act only on the project the connection is attached to. They are refused if the connection isn't attached to any project. |
| FR-9 | Messages that aren't project data, such as the server heartbeat, still reach every connection. |
| FR-10 | Administrators can see, per project, how many connections are attached. |

## 5. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-2, FR-3) | **Given** project P is running and restricted to group G, and user U is not in G. **When** U opens a view. **Then** U receives no tag values, device status, alarms or scheduler updates from P, and the view shows "no access to the running project". |
| AC-2 (FR-3) | **Given** user U may access the running project P. **When** a tag of P changes. **Then** U receives the new value, as today. |
| AC-3 (FR-4) | **Given** two browsers attached to P. **When** P is changed by another instance or by a save. **Then** both receive a "project changed" notification that names P, and the editor asks to reload, as today. |
| AC-4 (FR-5) | **Given** browsers attached to P and an administrator opens project Q. **When** the switch completes. **Then** every browser is told that Q is running. Browsers whose users may access Q receive Q's updates. The others get the "no access" message and nothing from P or Q. |
| AC-5 (FR-6) | **Given** security is disabled. **When** any browser connects. **Then** it receives all updates of the running project, as today. |
| AC-6 (FR-7) | **Given** a browser subscribed to tags T1 and T2 only, with "broadcast all" off. **When** T3 changes. **Then** it doesn't receive T3. |
| AC-7 (FR-8) | **Given** a connection that isn't attached to any project. **When** it asks to write a tag or query history. **Then** the request is refused with an "unauthorized" answer, and the tag is not written. |
| AC-8 (FR-9) | **Given** any connection, attached or not. **When** the heartbeat is sent. **Then** it receives it. |
| AC-9 (FR-10) | **Given** three browsers attached to P. **When** an administrator asks for the connection count per project. **Then** P shows 3. |
| AC-10 (regression) | **Given** the existing server and client test suites. **When** they run. **Then** they pass. |

## 6. Non-goals

* Running several projects at the same time, or letting each user choose a different project for the live runtime. That is phase 3. This phase prepares for it: every update is already labelled with its project.
* Opening a non-running project in the editor with live values.
* Revisions, conflict detection and presence for editing together (phase 4).
* Several main servers or high availability (phase 5).
* Changing the REST API or the permission model itself.

## 7. Decisions (open questions resolved at approval)

1. **Browsers without access (FR-2):** the connection stays open with a "no access" message, so it can follow when an administrator opens a project the user may access.
2. **Changing the access of a user who is connected:** the change applies at the next connection or the next project switch, not immediately. Accepted for phase 2.
3. **FR-10, connection count per project:** included, as a small admin endpoint.
