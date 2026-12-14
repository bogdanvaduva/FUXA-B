# PRD 003: Editing together

| | |
|---|---|
| Status | Approved 2026-12-12 (blanket approval of phases 3 to 5) |
| Roadmap | Phase 4 of [Architecture and roadmap](../../Architecture.md) |

## 1. Problem

Several engineers can open the editor of the same project at once, on one server or on several servers sharing a PostgreSQL store. Each editor saves the items it changed (a view, a device, a script, ...) with the copy it loaded. When two engineers change the same item, the last save silently overwrites the other one's work. Nobody can see that someone else is editing the same view.

## 2. Goal

A save based on an outdated copy of an item is refused instead of overwriting, and the engineer is told. Engineers see who else is editing which view of the project.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | Every saved item of a project (view, device, text, alarm, recipe, notification, script, report, map location, AR marker, and the general entries such as the layout) has a revision that changes whenever its stored content changes. |
| FR-2 | The editor knows the revision of every item it loaded and sends it with every save and delete. |
| FR-3 | A save or delete whose revision differs from the stored one is refused with a conflict; nothing is written. The answer gives the current revision. |
| FR-4 | A save without a revision (API integrations, older editors) works as today. |
| FR-5 | After a successful save the editor gets the new revision, so its next save of the same item is accepted. |
| FR-6 | On a conflict the editor shows a message naming the item and offers to reload the project. |
| FR-7 | Revisions work across several servers on one PostgreSQL store. |
| FR-8 | The editor reports which view it is editing. Every editor of the same project sees, next to each view, the other users editing it. Presence ends when the editor closes or disconnects. |
| FR-9 | (Amended 2026-12-14) Presence works across the servers sharing one PostgreSQL project store: an editor sees the editors of the same project on every server of the store. The editors of a server that stops or loses the store disappear within 30 seconds. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1, FR-2) | **Given** a project with view V. **When** the editor loads the revisions. **Then** it has a revision for V. |
| AC-2 (FR-3) | **Given** editors E1 and E2 loaded V at revision r1. **When** E1 saves V (r2) and then E2 saves V with r1. **Then** E2 gets 409 `conflict` with the current revision r2, and V keeps E1's content. |
| AC-3 (FR-5) | **Given** E1 saved V and got r2. **When** E1 saves V again with r2. **Then** it is accepted. |
| AC-4 (FR-4) | **Given** a save of V without a revision. **When** it is sent. **Then** it is written as today. |
| AC-5 (FR-3) | **Given** E2 loaded V at r1 and E1 changed V. **When** E2 deletes V with r1. **Then** it is refused. A delete of an item already deleted is accepted. |
| AC-6 (FR-6) | **Given** a conflict answer. **When** the editor receives it. **Then** it shows the conflict message with a reload action. |
| AC-7 (FR-8) | **Given** E1 and E2 on project P. **When** E1 opens view V. **Then** E2 sees E1 on V; when E1 closes the editor, E2 no longer does. Editors of another project don't see E1. |
| AC-8 (FR-7) | **Given** a revision computed from the stored row. **When** the same row is read through another server. **Then** the revision is the same. |
| AC-10 (FR-9) | **Given** E1 on server S1 and E2 on server S2, both on project P of one PostgreSQL store. **When** E1 opens view V. **Then** E2 sees E1 on V; when E1 closes the editor, E2 no longer does. When S1 stops without telling, E1 disappears from E2 after the presence expiry. |
| AC-9 (regression) | The server and client suites pass (same pre-existing client failures). |

## 5. Non-goals

* Merging concurrent changes, or editing the same view at the same time with live cursors.
* Revisions on the full project save (`POST /api/project`, import): it replaces the whole project.
* Locking a view while someone edits it.
