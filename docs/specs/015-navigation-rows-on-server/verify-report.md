# Verify report 015: The server filters the rows of the DB-fed navigation

| | |
|---|---|
| Gate | **Green** |
| Date | 2026-12-14 |

## 1. Test runs

| Suite | Result |
|---|---|
| Server (mocha, all of `server/test`) | 1729 passing, 91 pending, 0 failing (1720 before; includes the spec 003 ADR-005 tests) |
| Client | unchanged (no client change) |

## 2. Acceptance criteria

| AC | Evidence |
|---|---|
| AC-1 | `server/test/api/repeaterProjectDb.test.js` "spec 015: the line of the layout navigation answers only the rows the requester may open"; `server/test/runtime/navigationRows.test.js` "drops the rows the requester may not open" |
| AC-2 | `navigationRows.test.js` "reads the roles in every form the client accepts" (aliases, JSON, array, object, comma list; separators and case in column names) |
| AC-3 | `navigationRows.test.js` "drops the descendants of a dropped row", "survives a parent cycle", "filters nested children arrays" |
| AC-4 | `repeaterProjectDb.test.js` spec 015 case (no layout navigation: every row); `navigationRows.test.js` "knows the line of the layout navigation"; the spec 014 cases pass unchanged |
| AC-5 | §1 |

## 3. Differences and limits

* The server drops a row whose ancestor at any depth is dropped; the client checks only the row and its top-level ancestor. The server is stricter, never looser.
* A line that feeds the menu and a Repeater control gives the control the filtered rows too.
* URL lines are fetched by the browser: filtered in the browser only (known limitation).
