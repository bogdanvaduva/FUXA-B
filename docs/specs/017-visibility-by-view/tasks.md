# Tasks 017: Element visibility decided by a database view

Approved design: [design.md](design.md), [data-model.md](data-model.md). Tasks approved 2026-12-14
together with their implementation (the project owner approved all the tasks of this spec at the
design gate). One commit per task.

| Task | Content | WP | Status |
|---|---|---|---|
| TASK-001 | Shared rules module and its tests | WP-1 | Done |
| TASK-002 | SQLite backend: per-name evaluation, views, `notEvaluated` | WP-2 | Todo |
| TASK-003 | PostgreSQL backend: name resolution, views, savepoint per name; storage contract | WP-3 | Todo |
| TASK-004 | Client: `notEvaluated`, editor label and hint; Build commit | WP-4 | Todo |
| TASK-005 | Docs: Settings, storage schema, Known limitations, CHANGELOG, AGENTS | WP-5 | Todo |

---

## TASK-001: Shared rules module (design § 1.1, § 1.2)

Create `server/runtime/project/visibility-rules.js` exporting `decide`, `normalizeIdentity`,
`isTrue`, `isFalse`, `parseName`, `DEFAULT_FN`, `DEFAULT_TABLE`. New test
`server/test/runtime/visibilityRules.test.js`.

- **Given** rows granting and denying the same element for a user, **when** `decide` runs, **then**
  the element is `false` (deny wins); a grant alone is `true`; no row is `false`.
- **Given** identity groups `-1`, **then** every id is `true`, whatever the rows.
- **Given** `username`/`role` `''` or `NULL`, **then** the row applies to any user/role; otherwise
  the exact name/role is needed.
- **Given** `visible` as `true`, `1`, `'1'`, `'TRUE'` (grant) or `false`, `0`, `'0'`, `'false'`
  (deny) or `NULL` (neither), **then** they count as stated.
- **Given** a row with `groups` 6 **when** the user has groups 2 **then** it applies; groups 8 →
  not; user groups 0 → not; row groups `0`, `''`, `NULL` or absent → applies to anyone; a
  non-numeric `groups` → applies to nobody.
- **Given** rows of other elements, **then** they are ignored, and the input rows are not changed.
- **Given** `parseName`, **then** `a`, `s.a`, `_x1` parse; `'a b'`, `'a;b'`, `'"a"'`, `'a.b.c'`,
  `'1a'`, `''` give `null`.

## TASK-002: SQLite backend (design § 1.3)

Rewrite `evalElementVisibility` in `server/runtime/project/storage/sqlite/index.js` on top of
TASK-001. Extend `server/test/api/elementVisibility.test.js`; change the mixed-binding test as the
amended AC-6 says.

- **Given** a view `site_visibility` built from another table and elements bound to it, **when**
  two users are evaluated, **then** each gets exactly the elements the rows grant, and a deny row
  wins (AC-1).
- **Given** the default table with a `groups` column, and a view with `groups`, **then** groups
  are applied as in TASK-001; without the column the default table behaves as in spec 013 (AC-3).
- **Given** a view without `visible`, **then** its elements are `false` and an error is logged; a
  second, working name in the same request is still decided (AC-4, ADR-003).
- **Given** an invalid name, **then** no query runs for it, its elements are `false`, an error is
  logged (AC-5).
- **Given** an unknown name (or one with a schema other than `main`), **then** its elements are in
  `notEvaluated` and a warning is logged once per name; when every name is unknown the answer is
  `{ evaluated: false, visibility: {} }` (PRD open question 1).
- **Given** a rule row changed between two calls, **then** the second call uses it (AC-8).
- **Given** the existing spec 008/013 SQLite tests, **then** they pass, the mixed one with
  `{ evaluated: true, visibility: { a: true }, notEvaluated: ['b'] }` (AC-6).

## TASK-003: PostgreSQL backend and contract (design § 1.4–1.6)

`server/runtime/project/storage/postgres/index.js`: `_resolveVisibilityName`, a savepoint per
name, relation rows through `decide`, the all-fail rule. `storage/interface.md` and the route
comment in `server/api/projects/index.js`. PostgreSQL tests in `elementVisibility.test.js`,
skipped without `FUXA_TEST_PG`.

- **Given** the same `site_visibility` view and users as TASK-002 on PostgreSQL, **then** the
  decisions are the same (AC-2).
- **Given** a function and a view bound in one view, **when** the view fails, **then** the
  function's elements are still decided and the view's are `false` (ADR-003).
- **Given** a function and a view with the same name, **then** the function is called (FR-2).
- **Given** a single invalid or throwing name, **then** the backend rejects and the API answers
  `{ evaluated: true, visibility: {} }`, as before (AC-6).
- **Given** a mixed-case relation name, **then** it resolves with PostgreSQL's folding; function
  names keep exact case (PRD open question 4).
- **Given** the spec 008 PostgreSQL tests, **then** they pass unchanged (AC-6).

## TASK-004: Client (design § 2)

`gauges.component.ts` (`notEvaluated`, `isNotEvaluated`, `isElementHidden`,
`isRemovedByVisibility`), `fuxa-view.component.ts`, `repeater.component.ts`, `en.json`,
`editor.component.html`. Extend `client/test/element-visibility.test.cjs`. Rebuild `client/dist`
and commit it as a separate Build commit.

- **Given** a bound element whose id is in `notEvaluated`, **then** it follows its static Hide flag
  and is never removed; also through a panel prefix and a Repeater template id.
- **Given** a bound element not in `notEvaluated` and missing from the map, **then** it stays
  hidden (fail closed, unchanged).
- **Given** the editor, **then** the label reads "Visibility by function or view" and the hint no
  longer says custom bindings need PostgreSQL (FR-11).
- **Given** `npx eslint` on the changed files and `npm run build`, **then** both succeed.

## TASK-005: Docs (FR-12)

`docs/Settings.md`, `docs/storage-schema.md`, `docs/index.md` (Known limitations), `CHANGELOG.md`
(Unreleased, Added), `AGENTS.md`.

- **Given** the Settings page, **then** it documents the view contract with the optional `groups`
  column, an example for both stores, the updated default function, name resolution and case,
  unknown names on SQLite and failures.
- **Given** the Known limitations, **then** custom *functions* still need PostgreSQL, views work on
  both stores, and the missing SQLite statement timeout is listed.
- **Given** `npm test` in `server/`, **then** it passes with 0 failing (AC-9).
