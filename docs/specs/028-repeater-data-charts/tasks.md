# Tasks 028 — Charts and bar graphs fed by Repeater data

Status: Done 2026-12-17 (approved in advance by the project owner with the plan). Done one at a time, each
with its tests and a commit; verification in [verify-report.md](verify-report.md).

| Task | Title | ACs | State |
|---|---|---|---|
| TASK-001 | Parameter compiler `report-params.js` | AC-7 | done |
| TASK-002 | Runner options: bound values and time limit | AC-7, AC-11 | done |
| TASK-003 | Settings `reportMaxRows` / `reportTimeoutSec` | AC-11 | done |
| TASK-004 | Rows endpoint and line Test with `report` | AC-5, AC-7, AC-8, AC-10, AC-11, AC-13 | done |
| TASK-005 | Client models and `report-rows.ts` | AC-2, AC-3, AC-4, AC-10 | done |
| TASK-006 | `ReportDataService` and item values plumbing | AC-6, AC-8 | done |
| TASK-007 | Chart control with a Repeater data source | AC-4, AC-5, AC-9, AC-10, AC-11, AC-12 | done |
| TASK-008 | Bar and Pie graph with a Repeater data source | AC-2, AC-3, AC-5, AC-9 | done |
| TASK-009 | Editor: Data source dialog | AC-1, AC-14 | done |
| TASK-010 | Docs, browser check, verify report | AC-15 and all | done |

## TASK-001 — Parameter compiler

Create `server/runtime/project/report-params.js` (design §1.1) and `server/test/runtime/reportParams.test.js`.

- Given `SELECT * FROM t WHERE a = @x AND b = @x AND c = '@x' -- @x`, when compiled for SQLite, then the text is
  `… a = ?1 AND b = ?1 AND c = '@x' -- @x` and `params` is `[value of x]`.
- Given the same for PostgreSQL, then `$1` is used; given `tags @> '{}' AND x @@ q AND @device IS NULL`, then only
  `@device` is a parameter, compiled `$1::text`.
- Given dollar quotes, `E'\''`, `"@x"`, `[@x]` (SQLite), `/* @x */`, then nothing inside them changes.
- Given a value `'; DROP TABLE x; --`, then it is only in `params`, never in `text`.
- Given `wrapLimit('SELECT 1; ', 5)` and a text ending with `-- c`, then both produce a valid wrapped query.
- Given a period, then `from`/`to` have the dialect format (offset on PostgreSQL) and `from_ms`/`to_ms` the numbers;
  item fields with object JSON are flattened, other objects dropped, period names win.
- Given a URL with `@from` and `@name`, then the values are substituted encoded.

## TASK-002 — Runner options

`storage/sqlite/index.js`, `daqstorage.js` (`querySql`, `queryTables`, `_queryAppDb`, new `sqlDialect`),
`storage/postgresql/index.js`, `project/storage/postgres` `queryAsReader`, `prjstorage.queryAsReader` (design
§1.2). Test `server/test/storage/reportQuery.test.js`.

- Given options `{ params }`, when a SQLite runner runs `SELECT ?1 AS v`, then the row has the value.
- Given `timeoutMs: 200` and a query running longer (recursive CTE), then it rejects with `code 'timeout'` within
  about a second and the database is closed.
- Given no options, then the existing Repeater, navigation and visibility tests pass unchanged.
- Given `FUXA_TEST_PG`, then the PostgreSQL DAQ query and `queryAsReader` bind `$1` and stop at the time limit.

## TASK-003 — Settings

`runtime/server-settings.js`, `settings.default.js` (version), client `_helpers/server-settings.ts`, Server tab
template, `en.json`; tests in `server/test` (server-settings) and `client/test/server-settings.test.cjs`.

- Given no saved value, when the settings are read, then `reportMaxRows` is 10000 and `reportTimeoutSec` 15.
- Given `reportMaxRows: 50` or `reportTimeoutSec: 0`, when validated, then each has a range error.
- Given the client helper, then its ranges and groups equal the server's (existing comparison test).
- Given the Server tab, then it shows both fields with their labels.

## TASK-004 — Rows endpoint

`api/daq/index.js`: `_lineAccess` helper used by the GET routes and the new route, `POST /api/daq/repeater/rows`,
`report` on the line Test; `repeater-url.js` unchanged except a caller passing a substituted URL. Test
`server/test/api/reportRows.test.js`.

- Given a DB line `SELECT @from_ms AS f, @to_ms AS t, @device AS d`, when posted with a period and item, then the
  row holds the period and the device.
- Given a body with `sql`, then the saved SQL runs.
- Given the line permission excludes the user, then `403` and no rows.
- Given more rows than `reportMaxRows`, then `cut: true` and `count = reportMaxRows`.
- Given a slow query and `reportTimeoutSec: 1`, then `504`.
- Given an invalid SQL, then `400` and an error log line naming the line.
- Given the navigation line, then only the rows the user may open.
- Given a server URL line with `@from_ms`, then the stub fetch got the substituted URL.
- Given the Test with `report: true`, then `params` lists the names; without it the answer is as before.
- The GET route tests (`repeaterProjectDb.test.js`, URL line tests) still pass.

## TASK-005 — Client models and helper

`_models/report-source.ts`, `Chart.source`, `Graph.source`, `_helpers/report-rows.ts`; `client/test/report-rows.test.cjs`.

- Given rows with `dt` as ms, seconds, `YYYY-MM-DD HH:MM:SS` and ISO, then x is the same seconds value for the same
  instant; rows without a time are counted in `skipped`.
- Given `day, pump, m3` and series `pump`, then the graph has labels per day in row order and one dataset per pump,
  `null` where a day has no row.
- Given a pie, then one dataset from the first value column.
- Given `@device` and a JSON object field, then `itemParams` has `device` and the flattened keys.
- Given the same URL and values, then `substituteUrl` equals the server's.
- Given series and lines, then `toCsv` has a header and one line per x.

## TASK-006 — Data service and item values

`_services/report-data.service.ts`; `GaugesManager.initRepeaterGauge` / `initElementAdded` `itemValues`;
`RepeaterComponent` passes the item's placeholder values. Wiring test in `client/test/report-wiring.test.cjs`.

- Given a DB line, then `load` posts `{ repeater, line, from, to, item }` and maps 403 → `not-allowed`, 504 →
  `timeout`.
- Given a browser URL line, then the substituted URL is loaded in the browser and the items are cut at 10,000.
- Given a chart in a Repeater item, then its `setReport` gets the item's placeholder values; in a view opened from an
  item, the view's `placeholderValues`.

## TASK-007 — Chart control

`chart-uplot` (`setReport`, `loadReport`, series rebuild, interval, note, CSV export), `GaugesManager.setChartPropety`.

- Given a chart with `source`, when the view opens, then the rows are loaded for the initial range and drawn as
  one line per value column with its label, color and y-axis.
- Given a period change or refresh, then the rows are loaded again and the old figures stay until the answer.
- Given `refreshSec: 10`, then a load every 10 s, stopped when the view closes.
- Given `cut` or skipped rows or an error, then the note shows it.
- Given export, then a CSV of the drawn data is downloaded.
- Given a chart without `source`, then the DAQ path runs as before (existing tests).

## TASK-008 — Bar and Pie graph

`graph-bar`, `graph-pie` (`setReport`, own loading, toolbar with period menu and date range, note),
`GaugesManager.setGraphPropety`.

- Given a bar graph with `source` on `day, m3`, then one bar per row with the row label.
- Given series `pump`, then one colored bar per pump per day and a legend with the pumps.
- Given a pie with `source`, then one slice per row.
- Given the period menu or the date range, then the rows are loaded for that period.
- Given a graph without `source`, then the toolbar and the loading are as before.

## TASK-009 — Editor

`editor/report-source/` dialog, menu entries in `chart-config` and `graph-config`, list panel, translations.

- Given a chart definition, when **Data source…** is chosen, then the dialog edits its source and OK stores it.
- Given **Load columns** on a DB line, then the parameters and the columns are shown and offered in the fields.
- Given *Tags* chosen, then `source` is removed and the definition is as before.
- Given a definition with `source`, then the list shows the value columns and the data set / line.
- Given the dialog at 360 px wide, then nothing overflows (spec 023 ADR-004 classes).

## TASK-010 — Docs and verification

`docs/HowTo-Repeater.md` (section "Charts from Repeater data" with the worked report), `docs/HowTo-Chart-Control.md`
(link), `docs/Code-Architecture.md` (route, modules, service), `docs/index.md` Known limitations (open project
only, row cap / time limit, no PDF reports, no mixed charts), `CHANGELOG.md`, AGENTS.md notes; browser check;
`verify-report.md` with every AC and its evidence.

- Given the docs site build (`mkdocs build --strict` when available, else the link test), then no broken link.
- Given the full server and client test runs, then all pass (numbers in the verify report).
