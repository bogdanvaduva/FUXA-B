# Design 017: Element visibility decided by a database view

Status: Approved 2026-12-14, with the AC-6 exception written into the PRD.

Approved plan: [plan.md](plan.md), with [ADR-001](adr/ADR-001-shared-rule-evaluator.md),
[ADR-002](adr/ADR-002-name-resolution.md) and [ADR-003](adr/ADR-003-per-binding-outcome.md).
Data shapes: [data-model.md](data-model.md).

## 1. Server

### 1.1 `runtime/project/visibility-rules.js` (new, pure; ADR-001, WP-1)

```js
/**
 * @param {object[]} rows      rule rows: { element_id, username, role, visible, groups? }
 * @param {object}   identity  { username, groups, roles } (session identity, spec 008)
 * @param {string[]} elementIds the bound element ids to decide
 * @returns {{ [id: string]: boolean }} one entry per element id
 */
function decide(rows, identity, elementIds)

function normalizeIdentity(identity)  // → { username: string, groups: int, roles: string[] }
function isTrue(value)                // true, 1, '1', 'true' (any case)
function isFalse(value)               // false, 0, '0', 'false' (any case)
```

- `normalizeIdentity` is the code both backends carry today: `username` defaults to `'guest'`,
  `groups` is the integer part of a finite number (else `0`), `roles` is an array of strings (else
  `[]`). The PostgreSQL function path uses it too, so the function receives exactly what it
  receives today.
- `groups === -1` (administrator, API key, security off): every id is `true`.
- A row **matches** the identity when all three hold:
  - `username` is `null`, `''` or equal to the identity's user name (exact case, as today);
  - `role` is `null`, `''` or one of the identity's roles (exact case, as today);
  - `groups` is absent, `null`, `''` or `0`, **or** the identity's groups are `> 0` and
    `(Number(row.groups) & identity.groups) !== 0`. A value that is not a finite integer matches
    nobody (PRD open questions 2 and 3: a user without groups never matches a row with groups).
- An id is `true` when a matching row for it has `isTrue(visible)` and no matching row for it has
  `isFalse(visible)`. A `visible` value that is neither (e.g. `NULL`) neither grants nor denies.
- Rows whose `element_id` is not in `elementIds` are ignored; ids with no rows are `false`.
- Input rows are never changed. Column names are read as given (the backends select them by name,
  so they arrive in lower case).

### 1.2 Name check (shared helper in the same module)

```js
function parseName(name)  // → { schema: string|null, name: string } or null when invalid
const DEFAULT_FN = 'fuxa_element_visible';
const DEFAULT_TABLE = 'fuxa_element_visibility';
```

`parseName` trims the text and splits on `.`; one or two parts, each `^[A-Za-z_][A-Za-z0-9_]*$`
(the rule of spec 008). Anything else, including quotes, spaces, `;` and three parts, is `null`.

### 1.3 SQLite backend (`storage/sqlite/index.js`, WP-2)

`evalElementVisibility(bindings, identity, projectName, viewId)` keeps its signature.

1. Group the bindings by name (`fn`), as the PostgreSQL backend does today.
2. Decide each name in turn, each inside its own `try`:

| The name | What happens |
|---|---|
| Last part is `fuxa_element_visible` (any case, quotes stripped: today's `isDefaultFn`, unchanged) | Read the table `fuxa_element_visibility` (spec 013). Missing table: its ids `false`, error logged (as today). |
| `parseName` gives `null` | Its ids `false`; error logged `element visibility: invalid name '<name>'` (AC-5). No query. |
| A schema other than `main` (e.g. `public.my_fn`, a name brought from PostgreSQL) | Unknown: its ids go to `notEvaluated`. |
| `SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ? COLLATE NOCASE` finds nothing | Unknown: its ids go to `notEvaluated`; warning logged once per name (`element visibility: '<name>' is neither a table nor a view of the SQLite project store, the static Hide applies`). |
| Found | Read it as rule rows (below), then `decide`. |
| Any error while reading (missing column, broken view) | Its ids `false`; error logged with the name and the message (AC-4). |

Reading rule rows (the default table and found names alike):

```sql
-- "<stored name>" is the name sqlite_master returned, with " doubled; "groups" only when
-- SELECT 1 FROM pragma_table_info(?) WHERE name = 'groups' COLLATE NOCASE finds it
SELECT element_id, username, role, visible[, "groups"] FROM "<stored name>"
 WHERE project = ? AND view_id = ? AND element_id IN (?, ?, …)
```

The ids are sent in chunks of at most 500 parameters. The warned-once set is a module `Set` of
lower-case names, emptied by `init()` and `close()`.

3. The answer:
   - every name unknown (no id decided): `{ evaluated: false, visibility: {} }`, exactly today's
     answer, so an older client and the existing tests see no change;
   - otherwise `{ evaluated: true, visibility, notEvaluated }`, with `notEvaluated` present only
     when it has ids.

A per-name failure never rejects the promise on SQLite: the API's catch answers `evaluated: false`
on SQLite, which would show the elements (fail open). Only an error outside the per-name steps
(e.g. the store is closed) rejects, as today.

### 1.4 PostgreSQL backend (`storage/postgres/index.js`, WP-3)

Same signature, same client, `BEGIN READ ONLY` and `SET LOCAL statement_timeout = 5000`. For each
distinct name, in order:

```
SAVEPOINT fuxa_visibility
  target = _resolveVisibilityName(client, fn)     // § 1.5
  function  → today's unnest/LATERAL query (unchanged text, unchanged quoting)
  relation  → SELECT element_id, username, role, visible[, "groups"] FROM "<schema>"."<name>"
                WHERE project = $1 AND view_id = $2 AND element_id = ANY($3::text[])
              → visibility-rules.decide
  neither   → error 'visibility name '<fn>' is neither a function nor a table or view'
RELEASE SAVEPOINT fuxa_visibility
on error: ROLLBACK TO SAVEPOINT fuxa_visibility; ids false; error logged with name and message
```

Then `COMMIT`. If **every** name failed, the backend rejects with the first error after the
`ROLLBACK`, as it does today; the API then answers `{ evaluated: true, visibility: {} }` (fail
closed, unchanged). If at least one name was decided, it resolves
`{ evaluated: true, visibility }` with the failed names' ids `false`. PostgreSQL never answers
`notEvaluated` (PRD open question 1).

This keeps the spec 008 tests unchanged: one invalid or throwing function alone still rejects and
still answers `{ evaluated: true, visibility: {} }` through the API.

### 1.5 `_resolveVisibilityName(client, fn)` (PostgreSQL, ADR-002)

1. `parseName(fn)`; `null` → throw `invalid visibility function name '<fn>'` (today's message).
2. Function (exact case, as today's quoting):

```sql
SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.proname = $1
   AND (CASE WHEN $2::text IS NULL THEN n.nspname = ANY (current_schemas(true)) ELSE n.nspname = $2 END)
 LIMIT 1
```

   Found → `{ kind: 'function', sql: '"schema"."name"' }` built exactly as `_visibilityFnName`
   builds it today.
3. Relation (the database's folding, PRD open question 4):

```sql
SELECT n.nspname AS schema, c.relname AS name,
       EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'groups'
                  AND a.attnum > 0 AND NOT a.attisdropped) AS has_groups
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.oid = to_regclass($1) AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
```

   `$1` is the validated text as written (unquoted, so `to_regclass` folds it and searches the
   `search_path`, which is the store's schema). Found → `{ kind: 'relation', sql, hasGroups }`
   with `sql` = schema and name from the catalogue, each quoted with `"` doubled.
4. Neither → `null`.

The two lookups run inside the savepoint, so a lookup error is that name's failure.

### 1.6 Facade, API and contract

- `prjstorage.evalElementVisibility`: unchanged.
- `GET /api/project/view/:id/visibility` (`api/projects/index.js`): unchanged code. It sends the
  backend's answer as it is, so `notEvaluated` reaches the client. The comment above the route
  names views and `notEvaluated`.
- `storage/interface.md`, section "Element visibility function": rewritten for functions and
  views, the answer with `notEvaluated`, the per-name failures, and the all-fail rule.

## 2. Client (WP-4)

### 2.1 `ElementVisibilityContext` (`gauges/gauges.component.ts`)

```ts
export interface ElementVisibilityContext {
    evaluated: boolean;
    visibility: { [id: string]: boolean };
    /** bound element ids the server could not evaluate (SQLite, unknown name, spec 017) */
    notEvaluated?: string[];
    prefix?: string;
    templateId?: string;
}
```

### 2.2 `GaugesManager`

- New private static `visibilityIds(ga, visibility): string[]`: the lookup ids that
  `isElementHidden` builds today (template id, or the id without the prefix, then the id).
- New static `isNotEvaluated(ga, visibility): boolean`: `true` when one of those ids is in
  `visibility.notEvaluated`.
- `isElementHidden`: when `isNotEvaluated` → `!!ga.hide` (static Hide). Otherwise unchanged.
- `isRemovedByVisibility`: also `false` when `isNotEvaluated`, so the static Hide only hides and a
  tag action can still show the element (as for unbound elements).

### 2.3 Where the answer is read

- `fuxa-view.component.ts` `fetchElementVisibility`: copies `notEvaluated` (an array, else `[]`)
  into the context. A failed fetch stays `{ evaluated: true, visibility: {} }` (fail closed).
- `repeater.component.ts`: the `getViewVisibility` mapping copies `notEvaluated` too.
  `applyVisibility` skips an item whose id is in `visibility.notEvaluated`: the clone is left as
  built (its static Hide was applied through `isElementHidden` with the template id).
- `resclient` / `resdemo` keep answering `{ evaluated: false, visibility: {} }`.

### 2.4 Editor (FR-11)

- `en.json`:
  - `editor.transform-visibility`: "Visibility by function or view";
  - `editor.transform-visibility-title`: "Decide visibility with a function, view or table of the
    project database, for the signed-in user. Views and tables work on SQLite and PostgreSQL;
    functions need PostgreSQL storage (on SQLite only the default fuxa_element_visible)".
- `editor.component.html`: placeholder `schema.function or view`.
- Other language files keep their text: their keys still exist, and a translator updates them
  later (only `en.json` is required by the project rules).

## 3. Tests (WP-5)

| File | Cases | AC |
|---|---|---|
| `server/test/runtime/visibilityRules.test.js` (new) | grant; deny wins; no row → false; admin `-1`; `''`/`NULL` as any; `visible` as `true`/`1`/`'1'`/`'true'` and the false forms; `NULL` visible neither; groups: common bit matches, no common bit doesn't, `0`/`''`/`NULL` any, user groups `0` never matches a row with groups, non-numeric groups match nobody; rows of other elements ignored; `parseName` valid and invalid forms | AC-1, AC-3, AC-5 |
| `server/test/api/elementVisibility.test.js` (extended; SQLite always, PostgreSQL with `FUXA_TEST_PG`) | a view `site_visibility` built from another table: two users, deny wins (SQLite and PostgreSQL, same expectations); groups column on a view and on the default table; a view without `visible` → hidden and logged; invalid names on SQLite → hidden, no query, logged; unknown name on SQLite → `notEvaluated`, warning once; mixed: a working name and a broken one → the working one decided; PostgreSQL: function and view in one view, a function and a view with the same name → function; a rule row changed between two requests applies to the second; REST: the answer carries `notEvaluated`, a client header cannot change the identity | AC-1…AC-8 |
| `client/test/element-visibility.test.cjs` (extended) | an id in `notEvaluated` follows the static Hide flag and is never removed; with a prefix and with a template id | AC-1 (client side) |

**One existing test changes on purpose.** `elementVisibility.test.js` "SQLite stays not-evaluated
when a custom function is mixed with the default one" asserts today's whole-view flag
(`{ evaluated: false, visibility: {} }`). ADR-003 replaces that flag by one outcome per binding,
so the test becomes "SQLite decides the default binding and leaves an unknown name to the static
Hide": `{ evaluated: true, visibility: { a: true }, notEvaluated: ['b'] }`. Every other spec 008
and 013 test keeps its expectations (§ 1.3 and § 1.4 keep their answers). **AC-6 of the PRD says
all of them pass unchanged, so the PRD needs this one exception written into AC-6.**

## 4. Docs (FR-12)

- `docs/Settings.md`: the section becomes "Element visibility by database function or view": the
  view contract (columns, optional `groups`), a SQLite example and a PostgreSQL example of a view
  built from another table, the updated default function body with `groups`
  ([data-model.md](data-model.md) § 4), name resolution and case, unknown names on SQLite, failures.
- `docs/storage-schema.md` § "Element visibility function": functions or views; the optional
  `groups` column of `fuxa_element_visibility`.
- `docs/index.md`: the limitation becomes "Custom visibility *functions* need PostgreSQL; views
  and tables work on both stores", plus "SQLite has no statement timeout: a slow visibility view
  slows the view load".
- `CHANGELOG.md` under Unreleased, Added; `server/runtime/project/storage/interface.md`;
  `AGENTS.md` notes; the verify report.

## 5. Not changed

The route, its identity and its permissions; the stored binding (`visibility.fn`); the function
query text and its quoting; the static Hide flag and tag actions for unbound elements; no settings,
no schema change, no migration.
