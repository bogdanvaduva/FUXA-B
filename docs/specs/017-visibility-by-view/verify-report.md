# Verify report 017: Element visibility decided by a database view

Date: 2026-12-14. Gate: **approved by the project owner 2026-12-14**, with the PostgreSQL tests still to be run (open items).

## Runs

| Suite | Result |
|---|---|
| `server/` `npm test` (Node 22, Windows) | 1744 passing, 94 pending, 0 failing |
| `client/` `node --test test/*.test.cjs` | 187 passing, 0 failing |
| `client/` `npx eslint` on the three changed `.ts` files | no findings |
| `client/` `npm run build` | succeeds (Build commit 26405746, version 1.3.7-3450) |
| PostgreSQL tests (`FUXA_TEST_PG`, `test/compose.postgres.yml`, 2026-12-14) | full suite **1859 passing, 2 pending, 0 failing**. The first run found 9 failures, fixed in a follow-up commit: the function lookup of spec 017 compared schema ids with names (`n.oid = ANY (current_schemas(true))`, now `n.nspname`), which failed every PostgreSQL visibility query; the spec 018 test reached a reloaded copy of the backend module; the ADR-005 lock test read the JSON text as an object (the lock itself was right) |

## Acceptance criteria

| AC | Evidence | Status |
|---|---|---|
| AC-1 (view rows, two users, deny wins) | `elementVisibility.test.js` "spec 017: SQLite reads a view built from another table as rule rows"; REST "spec 017: SQLite answers per binding through the API"; `visibilityRules.test.js` "a grant shows, a deny wins…" | Pass |
| AC-2 (same decisions on PostgreSQL) | "spec 017: PostgreSQL reads a view as rule rows, with the same decisions as SQLite" (same rows and expectations as the SQLite test) | Pass |
| AC-3 (groups) | `visibilityRules.test.js` groups test; "spec 017: SQLite applies the optional groups column of a view and of the default table"; PostgreSQL "applies the groups column of a table bound by name" | Pass |
| AC-4 (failing view → hidden, logged) | "spec 017: SQLite hides the elements of a view that fails, the other names are still decided"; PostgreSQL "keeps a failing name to its own elements" | Pass |
| AC-5 (invalid names) | "spec 017: SQLite refuses a name that is not a plain identifier"; `parseName` tests; the PostgreSQL test of spec 008 "rejects invalid function names" | Pass on SQLite and the rules |
| AC-6 (functions and the default contract unchanged) | Every spec 008/013 test kept its expectations, except the SQLite mixed-binding test that the amended AC-6 names ("SQLite decides the default binding and leaves an unknown name to the static Hide"). The PostgreSQL function query text is unchanged. The PostgreSQL spec 008 tests pass unchanged. | Pass |
| AC-7 (session identity only) | REST "spec 017: SQLite answers per binding…": `?username=bob&groups=-1&roles=admin` from the browser is ignored | Pass |
| AC-8 (a changed row applies on the next load) | SQLite view test updates `site_access` between two calls; the same in the PostgreSQL test | Pass on SQLite |
| AC-9 (regression) | The full suites above; no migration (no schema change) | Pass |
| Client `notEvaluated` (design § 2) | `element-visibility.test.cjs` two spec 017 tests (static Hide, never removed, prefix and template id) | Pass |

## Documentation (FR-12)

`docs/Settings.md` (view contract, example, name resolution, updated default function with
`groups`), `docs/storage-schema.md`, `docs/index.md` Known limitations, `CHANGELOG.md` (Added),
`server/runtime/project/storage/interface.md`, AGENTS notes (local). Done.

## Open items

- Done 2026-12-14: the PostgreSQL tests ran (see Runs). They found that the function lookup
  compared schema ids with names, so every PostgreSQL visibility query failed; fixed.
- The client baseline in the AGENTS notes said 16 client failures predate phase 2; this run had 0.
  The 4 in `widget-shared-tag-bindings` were fixed by 840d05ee (2026-12-13), and the 12 in
  `svg-widget-colors` pass when Playwright Chromium is installed. The notes were corrected.
