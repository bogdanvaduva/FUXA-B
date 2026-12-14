# PRD 008: Element visibility checked by a database function

| | |
|---|---|
| Status | Approved 2026-12-13 with the proposed behaviour for open questions 1–4. |
| Requested by | Project owner, 2026-12-13 |
| Intent | [intent.md](intent.md) |

## 1. Problem

What an element shows in a view is decided only by design-time and tag-time means:

- A static **Hide** checkbox in the editor hides an element for everybody, always.
- **Hide/show actions** react to a tag value, but only element types that implement them
  (SVG shapes, value, button, input, select, switch, semaphore, image, panel) — not charts,
  graphs, tables, sliders, recipes, scheduler, progress, video or pipe.
- **Group/role permissions** exist on some controls, but they are fixed bitmasks/role lists
  stored with the element; they cannot express a rule over database data.

There is no way to bind an element's visibility to a rule kept in the projects database —
for example a PostgreSQL user-defined function that decides, from the signed-in user and
database content, whether the element may be shown. Doing it "by hand" today (a script writes
the function result into a tag, the element's action reacts to the tag) fails two ways: tags
are global, so a per-user result cannot be represented; and half the element types have no
hide/show action to bind to.

## 2. Goal

Every element displayed in a view can be given a visibility binding to a user-defined
function in the projects database. The server evaluates the function for the signed-in user
when the view is opened, and the client shows or hides each bound element accordingly — for
all element types, including plain SVG shapes. The function is provided by the integrator
(external to FUXA-B); FUXA-B only calls it, with the caller's identity, and applies the result.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | **Every element can be bound.** Any element that can be displayed in a view — plain SVG shapes/text/images and every HTML control type — can be given a visibility binding, configured in the editor next to the existing Hide checkbox and saved with the project (it travels with the view/project like the Hide flag). An element that already has a Repeater or panel context keeps working; cloned elements (Repeater items) use the decision for their template element. |
| FR-2 | **The database function decides, per user.** The binding names a user-defined function in the project database. When a view is opened, the server calls it with the signed-in user's identity (user name, groups and roles, taken from the authenticated session — never from client-supplied values), the current project and view, and the element id, and applies the returned yes/no per element. The same view therefore shows different elements to different users. With security off / no signed-in user, the function is called with the guest identity, exactly as permissions treat such a session today. |
| FR-3 | **Nothing is shown before the decision.** A bound element is not displayed until its decision is known (no flash of confidential elements), and is hidden when the function says no. If the evaluation fails (function missing or erroring, database unreachable), the bound element stays hidden and the failure is logged on the server — FUXA-B never silently shows an element whose check did not run. |
| FR-4 | **When it is evaluated.** The decision is taken when the view is opened and re-taken when the client reconnects or signs in again (new session identity). There is no periodic or tag-driven re-evaluation in this version; a changed decision applies from the next view load/reconnect. |
| FR-5 | **Only PostgreSQL can evaluate.** The binding needs the PostgreSQL project storage (that is where the function lives). With the SQLite project storage the binding is ignored and the element behaves as today (static Hide flag applies). The editor indicates that the binding needs PostgreSQL. |
| FR-6 | **Existing behaviour is unchanged.** Elements without a binding behave exactly as today: the static Hide flag, tag-driven hide/show actions and group/role permissions all keep working, and a binding on one element does not affect others. When a binding is present it is authoritative for that element (the static Hide flag no longer applies to it, so designers have one thing to reason about). |
| FR-7 | **Configuration rights.** Only users who may edit the project can set or change a binding (same right as the Hide checkbox). The function name is project configuration stored with the view; it is never taken from the viewing client. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1, FR-2) | **Given** a view with (a) a plain SVG shape, (b) a chart and (c) a button, each bound to the database function, and two users for whom the function answers differently **when** each user opens the view, **then** each user sees exactly the elements the function approved for them, and the server — not the browser — made the calls, with the session identity. |
| AC-2 (FR-3) | **Given** a bound element, **when** the view is opened by a user the function rejects (or the evaluation fails), **then** the element is never rendered visible at any point, and a failure is visible in the server log. |
| AC-3 (FR-4) | **Given** a signed-in user viewing a bound element, **when** the function result changes in the database, **then** the change applies on the next view load or reconnect — and the view does not need to be re-saved or the server restarted. |
| AC-4 (FR-5) | **Given** the SQLite project storage and a project whose elements carry bindings, **when** a view is opened, **then** the elements behave as they did before this feature (static Hide flag respected, nothing hidden by a function that cannot run), and no database call is attempted. |
| AC-5 (FR-6) | **Given** elements without a binding (static Hide, tag hide/show actions, group/role permissions), **when** views are opened, **then** their behaviour is unchanged; the existing editor, view and permission tests pass. |
| AC-6 (FR-1) | **Given** a bound element inside a Repeater template view, **when** the repeater renders its items, **then** every clone follows the template element's decision. |
| AC-7 (FR-7) | **Given** a user who may view but not edit, **when** they open a view, **then** they cannot influence the function name or arguments, and a bound element they may not see cannot be revealed by editing the page/project data they receive. |
| AC-8 (regression) | The server and client suites pass; saved projects/views without bindings are byte-compatible (no migration of existing projects). |

## 5. Non-goals

- Writing, installing or migrating the database function; it is an external database object
  owned by the integrator. FUXA-B requires no particular function body, only the call contract.
- Live/polling re-evaluation, tag-triggered re-evaluation, or evaluating in the editor preview.
- Support on the SQLite (or any non-PostgreSQL) project storage.
- Letting the browser call the database, or per-element visibility based on client-supplied
  identity claims.
- Replacing static Hide, tag hide/show actions or group/role permissions.

## 6. Open questions

1. **Function call shape.** Proposed: one function per binding, called once per element with
   `(username, groups, roles, project, view, elementId) → boolean`, batched by the server into
   a single database round-trip per view load (elements grouped by function). Alternative: one
   set-returning function per view returning `(elementId, visible)` rows — fewer calls, but the
   integrator must enumerate the view's elements inside SQL. To be confirmed at approval or in Plan.
2. **Evaluation failures.** Proposed: fail closed (bound elements hidden) + server log, per FR-3.
   Alternative: fail open and show the element as designed. To be confirmed.
3. **Guest identity.** With security off, permissions treat the session as administrator
   (`-1`). Proposed: the function receives the guest identity with that same full-permission
   marker, so existing single-user installations are not surprised. To be confirmed.
4. **Refresh.** Proposed: view load + reconnect/sign-in only (FR-4). To be confirmed whether a
   manual "re-check" (e.g. on socket reconnect already covered) suffices, or periodic refresh
   is wanted later (out of scope here).

## 7. Amendments

**2026‑12‑14 (review fixes)**

- **FR‑3:** an element whose evaluated decision is "not visible" is removed
  from the view instead of being created with `display: none`: it is not
  created, not bound to its tags and its static content is not in the page
  (it could otherwise be shown from the browser's developer tools). Repeater
  clones follow the same rule. Not evaluated bindings and the static Hide flag
  are unchanged (they still only hide). Visibility stays a display rule; tag
  values are protected by tag permissions (non‑goal unchanged).
- **FR‑2:** the project passed to the function is the project name also when
  the name is all digits (e.g. `2024`); it was taken as a project row id.
- Tests: `client/test/element-visibility.test.cjs` (`isRemovedByVisibility`),
  `server/test/api/elementVisibility.test.js` (all-digit project name).
