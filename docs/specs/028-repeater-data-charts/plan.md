# Plan 028 — Charts and bar graphs fed by Repeater data

Status: Approved 2026-12-17 by the project owner ("approved with the AC-13 change, go ahead with the design, I
also approve tasks, implementation and verify"); the AC-13 change below is applied to the PRD. PRD: [prd.md](prd.md) (approved 2026-12-17 with the proposals of Q-1 to Q-5).

This plan is about architecture only: which parts change, where the new code goes and the decisions behind it.
Contracts, field names and message shapes come in `design.md` and `data-model.md` (Phase 3).

## Approach

The rows come from the code that already reads a Repeater line: the same SQL runners, the same URL loader, the
same permission and navigation checks. Three things are new:

1. **Parameters.** The SQL or the address names values with `@name` (`@from`, `@to`, `@from_ms`, `@to_ms`, item
   fields). The server turns every `@name` outside literals and comments into a bound parameter of the
   database: the value is never pasted into the SQL (ADR-002).
2. **A rows request with limits.** A new endpoint runs a line with parameters and returns the rows plus what the
   chart needs to say about them (cut, count). The row cap and the time limit are server settings
   (ADR-003, ADR-004).
3. **The source on the chart definition.** A Line chart and a Bar/Pie chart (Setup → Design) get a source:
   *Tags* (today) or *Repeater data* with the column mapping. The control on the view keeps what it has today:
   the period, the refresh button, the look (ADR-001). A pure client helper turns rows into the data the chart
   draws, so it is tested without a browser.

Today's charts take no new path: a Chart or Graph without a source is *Tags* and runs the code it runs now.

## Parts

| Part | Where | Change |
|---|---|---|
| Parameter binding | new `server/runtime/project/report-params.js` | Pure module, no dependencies: tokenizes the SQL (strings, quoted names, comments, PostgreSQL dollar quotes), replaces `@name` with `?N` (SQLite) or `$N` (PostgreSQL), returns the value list; a repeated name gets one number; values formatted per dialect; URL substitution with encoding. |
| SQL runners | `runtime/storage/daqstorage.js` (`querySql`, `queryTables`, `_queryAppDb`), `storage/sqlite/index.js`, `storage/postgresql/index.js` (`query`), `project/storage/postgres` (`queryAsReader`), `prjstorage.queryAsReader` | Take an optional `options { params, maxRows, timeoutMs }`; without it they run as today. SQLite: bound values, `interrupt()` at the time limit; PostgreSQL: bound values, `SET LOCAL statement_timeout` = the smaller of the reader setting and the limit. Row cap per ADR-004. |
| URL loader | `runtime/project/repeater-url.js` | `loadItems(line, options)` substitutes the parameters into the saved URL and caps the items. |
| Rows endpoint | `server/api/daq/index.js` | New `POST /api/daq/repeater/rows` (ADR-003): finds the line in the saved project, applies the line permission and the navigation filter (code shared with the two GET routes, moved into one helper), runs it with the parameters and limits, answers `{ rows, count, cut }`. The two GET routes stay as they are. |
| Server settings | `runtime/server-settings.js` (`GROUPS.server`, `DEFAULTS`, `RANGES`, `validate`), client `_helpers/server-settings.ts`, Settings → Server tab | New key for the row cap and the time limit (10,000 rows, 15 s), the spec 023 way; read at start by `main.js`. |
| Models | client `_models/chart.ts`, `_models/graph.ts` | Optional `source` on `Chart` and `Graph`: type, data set, line, axis column, value columns (label, color, y-axis), series column, refresh interval. No `source` = *Tags*. |
| Rows → chart data | new client `_helpers/report-rows.ts` | Pure: rows → uPlot lines `{ x[], y[] }` for a Chart (axis parsed as a time), → labels + datasets for a Graph (row order, series pivot); counts the rows left out. Also builds the parameters from the period and the view's item fields. |
| Loading | client `_services/hmi.service.ts` (or a small `report-data.service.ts`) | Calls the endpoint; for a URL line loaded by the browser, substitutes and loads in the browser with the same helper and cap. Cancels a load overtaken by a newer one. |
| Chart control | `gauges/controls/html-chart/chart-uplot` | A *Repeater data* chart loads like the script chart does today (`getCustomData` → `setCustomValues`): on open, on period change, on refresh, on the interval. Shows loading, cut, left-out rows and errors in its toolbar. CSV export from the rows as drawn. |
| Graph controls | `gauges/controls/html-graph/graph-bar`, `graph-pie`, `gauges.component.ts` (`onReload`) | A *Repeater data* graph gets the rows instead of `getDaqValues`; its toolbar gets a period picker (the chart's range list and date-range dialog) only when the source is *Repeater data*. |
| Item parameters | `fuxa-view` → gauges | The placeholder values the view already holds for a Repeater item, map point or Panel (the ones used by `@field` texts and chart lines since `b0a9d12e`) are passed to the chart's load as parameters. |
| Editor | Setup → Line charts (`chart-config`), Bar & Pie charts (`graph-config`) | Source selector, data set/line picker, column fields with the names of a test run of the line (admins; others type them), value list (label, color, y-axis), series column, interval. |
| Docs | `docs/HowTo-Repeater.md`, `docs/HowTo-Chart-Control.md`, `docs/Code-Architecture.md`, `docs/index.md` (Known limitations), `CHANGELOG.md`, AGENTS.md notes | Worked report (flow per day per pump for a chosen month); limits; new route and module. |

## Decisions

- [ADR-001](adr/ADR-001-source-on-chart-definition.md) — The data source and column mapping live on the Line
  chart / Bar & Pie chart definition, not on the control; the control keeps the period.
- [ADR-002](adr/ADR-002-named-parameters-bound-on-server.md) — `@name` parameters compiled on the server into the
  database's own bound parameters by one tokenizer; date values formatted per dialect.
- [ADR-003](adr/ADR-003-rows-endpoint.md) — One new `POST /api/daq/repeater/rows` for chart loads; the existing
  GET routes are not changed.
- [ADR-004](adr/ADR-004-row-cap-and-time-limit.md) — The row cap by wrapping the query (`LIMIT cap + 1`) and the
  time limit by interrupt / `statement_timeout`; both are server settings.

## PRD change requested (rule 7)

**AC-13** asks that "with `?project=<name>` the rows are those of that project's line". FR-11 says the rows are
read "for the project of the view, as Repeater rows are today", and Repeater rows today always come from the
**open** project: the two GET routes ignore `?project=`. Supporting other project runtimes would also change the
Repeater control and the layout menu, which is beyond this PRD.

Proposal: change AC-13 to *"The rows are those of the open project's line, as other Repeater rows; on a scaled
cluster a front answers the request"*, and add the Known limitation *"Charts fed by Repeater data, like the
Repeater, read the open project's data sets only, also in a view opened with `?project=`."* This needs your
approval before Phase 3.

## Risks

- **`@` in PostgreSQL SQL.** `@` is also an operator there (`@>`, `@@`, `@ x`). The tokenizer takes only `@`
  directly followed by a letter or `_` as a parameter, skips `@@` as an operator, and ignores strings, quoted
  names and comments. A query that writes an operator as `a @b` would be read as a parameter: documented, and
  the line's Test shows the parameters it found. Tests cover the operators.
- **Wrapping the query.** `SELECT * FROM (<sql>) q LIMIT n` fails for a statement that is not a single
  `SELECT`/`WITH`/`VALUES` (already the only thing the runners allow: PostgreSQL's extended protocol takes one
  statement, SQLite runs the first). A trailing `;` is removed. Row order: the wrapped query keeps the inner
  `ORDER BY` in SQLite and PostgreSQL in practice; the docs say to put the `ORDER BY` in the line and the tests
  check the order on both.
- **Time zones.** `@from` / `@to` are local times of the bSCADA server (Q-1). The PostgreSQL value carries the
  offset so a `timestamptz` column compares the right instant whatever the session time zone; SQLite gets the
  text form of its `datetime()` values. `@from_ms` / `@to_ms` avoid the question for millisecond columns (the
  SQLite DAQ `dt`).
- **Existing callers of the runners.** Repeater lines, the line Test, element visibility and the navigation
  rows call the same functions. The new options are optional and the old call shapes stay; the existing
  Repeater, navigation and visibility tests run unchanged.
- **Load on the database.** A report can be heavy. The time limit stops it; the refresh interval has a minimum
  (design); a load overtaken by a newer one is cancelled in the client (the server finishes or times out).
- **Scaling.** `/api/daq` is answered by a front; a worker answers 503 as for every API (`workerOnlyRoutes`).
  Nothing to add.

## Tasks (outline, detailed in Phase 4)

1. `report-params.js` with its tests (tokenizer, both dialects, URL, values).
2. Runner options: SQLite DAQ, App DB, project tables, PostgreSQL DAQ, `queryAsReader`; cap and time limit;
   tests on SQLite and on PostgreSQL (`FUXA_TEST_PG`).
3. Server setting for the limits (server + client helper + Server tab + comparison test).
4. Rows endpoint with permission, navigation filter, parameters, limits; URL loader options; tests.
5. Client models and `report-rows.ts` with `node --test` tests.
6. Chart control: loading, toolbar notes, export.
7. Bar and Pie graph: loading and runtime period picker.
8. Item parameters from the view.
9. Editor: source section in the Line chart and Bar & Pie chart dialogs.
10. Docs and the browser check of the worked report; verify report.
