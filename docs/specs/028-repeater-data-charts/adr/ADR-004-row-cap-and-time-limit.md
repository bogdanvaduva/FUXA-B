# ADR-004 — Row cap by wrapping the query, time limit by interrupt / statement_timeout, both server settings

Status: Accepted 2026-12-17 (approved with the plan).

## Context

PRD FR-9 / Q-2: at most 10,000 rows and 15 s per load, set per server. Reading every row and cutting the array
afterwards would still load a million-row result into the server's memory. The runners differ: SQLite returns
all rows from `db.all`, PostgreSQL returns the whole result of `query`.

Alternatives for the cap:

1. **Cut in memory.** Simple; no protection against a huge result.
2. **Cursors** (`pg` cursor, `sqlite3` `each`). PostgreSQL needs a new dependency or `DECLARE`; SQLite's `each`
   cannot stop early without `interrupt()`.
3. **Wrap the query**: `SELECT * FROM (<sql>) AS q LIMIT <cap + 1>`. One rule for both dialects; the database
   stops at the cap; the extra row tells that the result was cut.

For the time limit: SQLite has `interrupt()` on the connection (each runner already opens its own connection;
spec 019 does the same for visibility rules); PostgreSQL has `SET LOCAL statement_timeout` in the read-only
transaction the runners already open.

## Decision

- Cap: option 3, only for chart loads (the Repeater keeps its behaviour). A trailing `;` is removed before
  wrapping. URL lines: the items are cut after loading (their size is already capped at 10 MB, spec 019).
- Time limit: `interrupt()` after the limit on SQLite; on PostgreSQL the smaller of `daqstore.reader.
  statementTimeout` and the limit. A stopped query answers `504`.
- Settings: one key in the `server` group of `runtime/server-settings.js` (spec 023: `GROUPS`, `DEFAULTS`,
  `RANGES`, `validate`, client `_helpers/server-settings.ts`, Server tab), defaults 10,000 rows and 15 s,
  applied at the next start like the other keys of that group.

## Consequences

- A line whose SQL is not a single `SELECT` / `WITH` / `VALUES` fails when wrapped; the runners already accept
  nothing else. The error is the database's and shows in the chart.
- The inner `ORDER BY` is kept by SQLite and PostgreSQL for this form; the docs ask for the `ORDER BY` in the
  line, and the tests check the order on both.
