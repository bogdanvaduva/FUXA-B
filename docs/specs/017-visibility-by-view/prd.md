# PRD 017: Element visibility decided by a database view

| | |
|---|---|
| Status | Approved 2026-12-14 with the proposed behaviour for open questions 1–4. |
| Requested by | Project owner, 2026-12-14 |
| Builds on | [PRD 008](../008-element-visibility-function/prd.md) (visibility by function), [PRD 013](../013-sqlite-element-visibility/prd.md) (default contract on SQLite) |

## 1. Problem

An element's visibility can be bound to a user-defined database function (spec 008). Only the
PostgreSQL project storage can run such a function. On SQLite, FUXA-B evaluates only the default
table-driven contract (`fuxa_element_visible` over the `fuxa_element_visibility` table, spec 013).
A binding to any other name is ignored there and the static Hide flag applies. SQLite projects
therefore can't have their own visibility rules: SQLite has no user-defined SQL functions.

Even on PostgreSQL, the rules of the default contract live in one table that is maintained row by row.
Rules that come from other data, such as the users of a site or the equipment of a line, need a
function to be written.

## 2. Goal

A visibility binding can name a **database view** (or a table) instead of a function, on SQLite and
on PostgreSQL alike. The view returns rule rows with the columns of the default contract, plus an
optional groups column. FUXA-B filters the rows by the parameters a visibility function receives:
the project, view, element, user name, roles and groups. It then applies the rules of the default
contract. The integrator writes the rule once as SQL (joins, unions, conditions over any data in the
project database), and the same project works on both stores.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | **One binding field, a function or a view.** The name entered for **Visibility by function** in the editor can be a function or a view (or a table) of the project database. Nothing new is stored with the element, and existing bindings keep their meaning. |
| FR-2 | **How the name is resolved.** On **PostgreSQL**, a name that is a function is called as today (spec 008, unchanged). A name that is not a function but a view or table is read as rule rows (FR-3). On **SQLite**, the default name `fuxa_element_visible` keeps reading `fuxa_element_visibility` (spec 013, unchanged). Any other name is read as rule rows from the view or table of that name. When a PostgreSQL schema has both a function and a view with the name, the function wins. |
| FR-3 | **Rule rows.** The view must provide the columns `project`, `view_id`, `element_id`, `username`, `role` and `visible`, with the meanings of the default table: `''` in `username` or `role` means "any". `visible` is true/false; on SQLite it is 1/0. It may also provide `groups` (FR-4). Other columns are ignored. |
| FR-4 | **Groups column (optional).** A rule row may carry `groups`, a group bitmask. `0` or empty means "any groups". Otherwise the row applies only to a user who has at least one of its groups. The default table `fuxa_element_visibility` may carry the same optional column, with the same meaning. |
| FR-5 | **The rule.** For an element bound to a view, administrators always see it. Everybody else sees it only when at least one row of the view grants it and no row denies it (a deny wins over a grant). A row applies to the user when its project, view and element match and its user name, role and groups (FR-4) match. These are the rules of the default contract (spec 008/013), so a table and a view behave the same. |
| FR-6 | **The identity.** The user name, groups and roles come from the authenticated session, as for functions (spec 008 FR-2), including the guest identity when security is off. Nothing the browser sends is used to filter the rows. |
| FR-7 | **Failures.** If the named view exists but can't be read, lacks a required column, or the query fails, the bound elements stay hidden and the failure is logged on the server (fail closed, as for functions). |
| FR-8 | **Safe names.** The bound name is project configuration, set only by users who may edit the project (spec 008 FR-7). It must be a plain database identifier, optionally schema-qualified on PostgreSQL. FUXA-B checks that the view or table exists in the database's catalogue before reading it, and refuses any other text (fail closed, logged). FUXA-B only reads the view. |
| FR-9 | **When it is evaluated.** As for functions: when the view is opened, and again on reconnect or sign-in (spec 008 FR-4). A changed row or view definition applies from the next view load, with no re-save or restart. |
| FR-10 | **Existing behaviour unchanged.** PostgreSQL function bindings, the default contract on both stores, the static Hide flag, tag hide/show actions and group/role permissions behave as before. A project with no view bindings sees no change. |
| FR-11 | **Editor.** The binding is labelled as a function or a view, and the hint no longer says that only PostgreSQL can evaluate custom bindings. |
| FR-12 | **Docs.** Settings (the view contract with an example for SQLite and PostgreSQL, the groups column), the project storage schema notes, the Known limitations entry "Custom visibility functions need PostgreSQL" (reduced to: custom *functions* need PostgreSQL, views work on both), and the CHANGELOG. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-2, FR-3, FR-5) | **Given** a SQLite project with a view `site_visibility` that returns rule rows built from another table, and a view with elements bound to `site_visibility`, **when** two users for whom the rows differ open the view, **then** each sees exactly the elements the rows grant them, and a deny row hides an element despite a grant. |
| AC-2 (FR-2) | **Given** the same view `site_visibility` and the same bindings on the PostgreSQL store, **when** the same users open the view, **then** they see the same elements as on SQLite. |
| AC-3 (FR-4) | **Given** rule rows with `groups` set, **when** a user with one of those groups, a user without them, and an administrator open the view, **then** the first sees the element, the second doesn't, and the administrator always does. `groups` = 0 or empty matches any user. The same holds for the default table when it has the `groups` column. |
| AC-4 (FR-7) | **Given** a binding to a view without the `visible` column, or one whose query fails, **when** the view is opened, **then** the bound elements are hidden and the server log shows the failure. |
| AC-5 (FR-8) | **Given** a binding whose name is not a plain identifier (for example it contains a quote, a semicolon or a space), **then** no query is run with it, the bound elements are hidden and the refusal is logged. |
| AC-6 (FR-2, FR-10) | **Given** a PostgreSQL function binding and a default-contract binding, **when** views are opened, **then** the decisions are the same as before this feature, and the existing visibility tests of specs 008 and 013 pass unchanged, except the SQLite test "stays not-evaluated when a custom function is mixed with the default one": it checks the view-wide flag that ADR-003 replaces with one outcome per binding (amended 2026-12-14 at the design gate). |
| AC-7 (FR-6) | **Given** a view binding, **when** the browser sends identity values of its own, **then** the rows are filtered only by the session identity. |
| AC-8 (FR-9) | **Given** a user viewing a bound element, **when** a rule row changes, **then** the change applies on the next view load, with no re-save or restart. |
| AC-9 (regression) | The server and client suites pass; projects without view bindings need no migration. |

## 5. Non-goals

- Views with parameters, or calling arbitrary SQL from the binding: the view's rows are filtered
  only by the parameters listed in FR-5.
- Creating, installing or migrating the view: it is a database object owned by the integrator.
- Custom *functions* on SQLite (SQLite has none).
- Live, polling or tag-driven re-evaluation; evaluation in the editor preview.
- A `groups` parameter for custom PostgreSQL functions beyond what they already receive (they get
  the groups bitmask today).

## 6. Open questions (proposed behaviour in bold)

1. **A name that is neither a function nor a view.** Today, on SQLite, a binding to a function name
   is ignored and the static Hide flag applies. Projects moved from PostgreSQL may carry such
   bindings. **Proposed: on SQLite, a name that doesn't exist as a view or table keeps today's
   behaviour (ignored, static Hide applies) and logs a warning once per name; a name that exists but
   fails is fail-closed (FR-7). On PostgreSQL a missing name stays fail-closed, as today.**
   Alternative: fail closed everywhere, which is safer but could hide elements in existing SQLite
   projects after the upgrade.
2. **Groups for users in role mode.** With role-based users (`userRole` setting) the session has
   roles but may have no groups bitmask. **Proposed: a row with `groups` set never applies to a
   user without groups (so it can't grant or deny them); rows with `groups` 0 or empty apply as
   usual.**
3. **Which bits count.** Element permissions use bits 0-7 for "enabled" and 8-15 for "show".
   **Proposed: `groups` is compared with the user's groups bitmask as a whole (any common bit
   matches), the way the function receives it.**
4. **Name case.** **Proposed: names are matched as the database does for unquoted identifiers
   (PostgreSQL folds to lower case; SQLite ignores case).**
