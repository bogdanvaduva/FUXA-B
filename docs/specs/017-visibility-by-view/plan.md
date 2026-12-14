# Plan 017: Element visibility decided by a database view

Status: Approved 2026-12-14.

Approved PRD: [prd.md](prd.md), approved 2026-12-14 with the proposed answers to open questions 1–4.

## Architecture

```
GET /api/project/view/:id/visibility            (api/projects, unchanged route and identity, spec 008)
        │  bindings [{ id, fn }] from the stored view, identity from the session
        ▼
prjstorage.evalElementVisibility(bindings, identity, project, view)
        │
        ├── storage/postgres                         ├── storage/sqlite
        │   per distinct name (ADR-002):             │   per distinct name (ADR-002):
        │   function? → call it (spec 008, as today) │   default name → table fuxa_element_visibility
        │   view/table? → read rule rows             │   view/table? → read rule rows
        │   neither → fail closed                    │   neither → not evaluated (static Hide), warn once
        │   each name in a SAVEPOINT (ADR-003)       │   each name on its own (ADR-003)
        │                                            │
        └──────────────► runtime/project/visibility-rules.js  (pure, shared; ADR-001)
                         decide(rows, identity, elementIds) → { id: true|false }
                         admin sees; grant needed; deny wins; username / role / groups match
        ▼
answer { evaluated, visibility: { id: bool }, notEvaluated: [id] }
        ▼
client GaugesManager.isElementHidden / isRemovedByVisibility, RepeaterComponent.applyVisibility:
an element listed in notEvaluated follows the static Hide flag (ADR-003)
```

- **One evaluator for rule rows, on both stores.** The matching rules of the default contract move
  to a pure module, `runtime/project/visibility-rules.js`, with the optional `groups` column. The
  backends only resolve the name and read the rows of the requested project, view and elements. The
  SQLite default table and every view or table, on either store, go through the same function, so a
  table and a view behave the same everywhere (FR-3, FR-4, FR-5). On PostgreSQL the default contract
  stays the integrator's function (spec 008): the docs give an updated default function body that
  honours the `groups` column. See [ADR-001](adr/ADR-001-shared-rule-evaluator.md).
- **The name is resolved in the catalogue, then read with a quoted identifier.** The name is
  validated as an identifier (PostgreSQL: `name` or `schema.name`; SQLite: `name` or `main.name`),
  then looked up: on PostgreSQL, a function first (as today), then a relation (`to_regclass`: table,
  view, materialized view); on SQLite, a table or view in `sqlite_master`, compared without case.
  The rows are read with the name the catalogue returns, quoted, and with every value as a
  parameter. The `groups` column is selected only when the catalogue lists it. Function bindings
  keep today's exact-case quoting, so existing bindings are unchanged (FR-10). See
  [ADR-002](adr/ADR-002-name-resolution.md).
- **One outcome per binding, not per view.** The answer gains `notEvaluated`: the bound elements
  whose name exists neither as a function nor as a view on SQLite. They follow the static Hide flag
  and a warning is logged once per name (PRD open question 1). Elsewhere, failures stay fail-closed
  but are limited to their own name: on PostgreSQL each name runs inside a SAVEPOINT of the
  read-only transaction, so one broken view doesn't hide the elements bound to a working function.
  `evaluated` stays `true` whenever the store evaluates, so older logic keeps working. See
  [ADR-003](adr/ADR-003-per-binding-outcome.md).
- **Identity and timing unchanged.** The session identity of spec 008 (user name, groups bitmask,
  roles, guest and admin as `-1`) is what the rows are filtered by. Evaluation happens on view load
  and reconnect, with no cache (FR-6, FR-9).
- **Read-only.** PostgreSQL: the existing `BEGIN READ ONLY` transaction with its 5 s statement timeout.
  SQLite: plain `SELECT` on the project store connection (SQLite has no statement timeout: a slow
  view slows the view load; documented).
- **No schema change in FUXA-B.** The views and the optional `groups` column are integrator objects.
  Nothing new is stored with the element.

## Work packages

| WP | Content | PRD |
|---|---|---|
| WP-1 | `runtime/project/visibility-rules.js`: `decide(rows, identity, ids)` (username, role, groups matching; admin; grant and deny; NULL and `''` as any; `visible` as boolean, 1/0, `'true'`/`'false'`) | FR-3, FR-4, FR-5 |
| WP-2 | SQLite backend: name validation and catalogue lookup, default table and views through `decide`, `notEvaluated` for unknown names (warning once per name), column check, fail closed per name | FR-2, FR-7, FR-8, open questions 1, 4 |
| WP-3 | PostgreSQL backend: per name, function or relation (catalogue), rule rows read through `decide`, SAVEPOINT per name, missing name fail-closed; facade and `interface.md` contract (`notEvaluated`) | FR-2, FR-7, FR-8, FR-10 |
| WP-4 | Client: `notEvaluated` in `ElementVisibilityContext` (view and Repeater), `isElementHidden` / `isRemovedByVisibility` / `applyVisibility` follow the static Hide flag for those ids; editor label and hint (i18n `en.json`) | FR-1, FR-11 |
| WP-5 | Tests (rules, both backends with a view built from another table, groups, broken view, invalid names, unknown name on SQLite, function binding unchanged, PostgreSQL through `FUXA_TEST_PG`); docs: Settings, storage schema notes, Known limitations, CHANGELOG | AC-1…AC-9, FR-12 |

## Risks and constraints

| Risk | Mitigation |
|---|---|
| SQL injection through the bound name | Identifier rule, catalogue lookup, then the catalogue's name quoted; every value is a parameter. Only project editors set the name. |
| A view the integrator writes is slow (SQLite has no timeout) | Rows are filtered by project, view and element ids in the query, so the database can push the filter into the view; documented. PostgreSQL keeps its 5 s timeout. |
| A PostgreSQL view that reads data the FUXA login may read but viewers should not | The view only produces yes/no decisions for elements: no row content reaches the browser. |
| Mixed-case names | Relations follow the database's folding (PRD open question 4); functions keep today's exact-case quoting, documented. |
| An older client that ignores `notEvaluated` | It hides those elements (fail closed). The client and server ship together in this repository. |
| Behaviour change for SQLite projects whose bindings name a view that now exists | Intended (FR-2). Bindings to names that don't exist behave as before. |
