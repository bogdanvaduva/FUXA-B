# Verify report 028 — Charts and bar graphs fed by Repeater data

Date: 2026-12-17. Gate: **green**, approved in advance by the project owner ("approved with the AC-13 change, go
ahead with the design, I also approve tasks, implementation and verify").

## Runs

| Check | Result |
|---|---|
| Server `npm test` with `FUXA_TEST_PG` and `FUXA_TEST_REDIS` (Windows, Node 22.23.3) | 2183 passing, 2 pending, 0 failing; the spec 028 tests are `reportParams` (19), `reportQuery` (10), `reportRows` (11) and additions to the server-settings, PostgreSQL DAQ and reader tests |
| Client `node --test test/*.test.cjs` (Playwright Chromium) | 281 passing, 0 failing; the spec 028 tests are `report-rows` (11), `report-wiring` (7) and one in `server-settings`, and `repeater-chart-lines` follows the new item-values signature |
| ESLint on the new and changed TypeScript files; `tsc -p src/tsconfig.app.json --noEmit`; Angular build | clean (the build warnings were there before) |
| Browser, new build: a bSCADA server on port 18821 with its own `userDir`, security on (admin), `reportMaxRows` 100, the built bundle; a project with a bar graph (`day, pump, m3`, series `pump`), a bar graph on a 300-row line, a Chart (`dt, pressure, flow`, y-axes 1 and 2, one row without time) and a Repeater of two sites whose template holds the first bar graph; all lines on the FUXA App DB with `@from_ms`, `@to_ms`, `@site` | all checks below pass, no page errors |
| Browser, editor at 360 and 1280 px: Design → Line charts / Bar & Pie Charts → **Data source…** | both dialogs open and load columns, nothing overflows, no page errors |
| Browser, previous build (`client/dist` of `7580b3ee`) on the same project | view and editor without errors; the old editor saves charts and graphs and the sources stay |
| Docs | relative links and anchors of the changed pages checked by script (mkdocs is not installed here): 0 broken |

## Acceptance criteria

| AC | Evidence | Result |
|---|---|---|
| AC-1 Tags / Repeater data in the Chart and Graph dialogs; data sets and lines (DB and URL) | Browser editor: the definition menu has **Data source…**; the dialog offers *Tags* / *Repeater data*, the data sets and their lines with their kind ("database", "URL, server", "URL, browser"); **Load columns** shows "25 rows for the last 24 hours Parameters: to_ms" (Chart) and "6 rows … Parameters: from_ms, to_ms, site" (Graph). `report-wiring` editor test: menu entries in both configs, *Tags* removes `source`, the list shows "Repeater data: <data set> / <line>" and the value columns, *Add line* hidden with a source | Pass |
| AC-2 bar graph `day, m3`: one bar per row, row order and label | `report-rows` "graph labels order"; browser: the Repeater items (one pump each) draw one bar per day, labels `day 1`…`day 3`, values 11/21/31 and 15/25/35 | Pass |
| AC-3 series `pump`: a group per day, one colored bar per pump, legend | `report-rows` series pivot; browser: the first graph draws per day a blue P1 and a red P2 bar (11/15, 21/25, 31/35) with two legend entries | Pass |
| AC-4 Chart `dt, pressure, flow`: two lines on the time axis, label, color, y-axis | `report-rows` `toChartData` (x in seconds, series per value column with yaxis); browser: the Chart draws the two lines on two axes from the rows of the 8-hour period | Pass |
| AC-5 period change and from–to range re-run the line with those values | Browser: initial loads 24 h (graphs) and 8 h (chart); "Last week" → a load of 168 h and the label "Last week"; the clock icon opens the date range dialog; `report-wiring` graph test: the chosen dates are the `from` / `to` sent. API: `@from_ms` returned equals the `from` sent. A line without `@from` returns the same rows for every period (`reportRows` "runs the saved SQL…") | Pass |
| AC-6 a report view per Repeater item with `@device` | Browser: the Repeater's two items post `item: { site: 'P1' }` / `{ site: 'P2' }` and each draws only its pump; `reportRows` "the item value selects the rows of that item"; `report-wiring` item values test | Pass |
| AC-7 injection is a value; SQL in the body ignored | API on the running server: `site = "'; DROP TABLE x; --"` and `sql: 'SELECT 1 AS hacked'` in the body → 200 with 0 rows; `reportRows` "an injection value is only a value…", `reportQuery` "an injection value is only compared, the tables stay", `reportParams` injection strings stay values | Pass |
| AC-8 a user outside the line's groups: "not allowed", no rows | `reportRows` "a line permission excludes the user with 403 and no rows"; `report-wiring` data service: 403 → `not-allowed` → the note "Not allowed to read this Repeater data line" | Pass |
| AC-9 reload on open, period, refresh, interval; old figures stay | Browser: one load per control at open (the double load at start found here is fixed), "Last week" and refresh reload; `report-wiring`: `interval(Math.max(REPORT_MIN_REFRESH_SEC, seconds) * 1000)` stopped on destroy (chart and graph), an error keeps the drawn figures and sets the note, start triggers load once, a user refresh always loads | Pass |
| AC-10 text values / no time left out and counted; SQL error shown and logged | Browser: the Chart's row without time gives the note "1 rows left out: no time or label, or no number"; `report-rows` skipped counts; `reportRows` "a SQL error answers 400 and is logged with the line name", the note shows the message | Pass |
| AC-11 cut at the limit with a note; slow query stopped with a message | Browser: the 300-row line draws 100 bars with the warning "Only the first 100 rows are drawn…"; API `count: 100, cut: true`; `reportRows` "cuts the rows at reportMaxRows", "stops a query after reportTimeoutSec with 504"; `reportQuery` time limit on SQLite, App DB and PostgreSQL | Pass |
| AC-12 tooltip, legend, data labels, CSV of the drawn rows | The graphs keep the chart.js tooltip, legend and data-labels plugins (data labels visible in the browser); `report-rows` `toCsv` (time and one column per series, CRLF); `report-wiring` chart: the export button only for a report chart downloads `toCsv` of the drawn data | Pass (the CSV download itself was not clicked in the browser) |
| AC-13 the rows of the open project's line; a front answers in a cluster | The route reads the line from the running project (`_lineAccess`, as the GET Repeater routes) and is not in `workerOnlyRoutes`; listed in Known limitations | Pass |
| AC-14 existing charts unchanged; previous build empty without error, settings kept | Client suite incl. chart, graph and Repeater chart-line tests; server suite; previous build: the view opens without page errors and sends no rows request, its editor saves the charts and graphs (`POST /api/projectData` `charts`, `graphs`) and `GET /api/project` still has every `source` | Pass |
| AC-15 how-tos with the worked report; CHANGELOG, Known limitations | `docs/HowTo-Repeater.md` §6 (parameters, steps, toolbar, worked report "volume per pump per day", SQLite variant, note on Repeater lines), `docs/HowTo-Chart-Control.md` (link), `docs/Settings.md` (Rows / Time per load), `docs/Code-Architecture.md`, `docs/index.md` Known limitations, `CHANGELOG.md` Unreleased | Pass |

## Findings during verification

- **Graphs loaded twice at start** (browser): the bar graph's 500 ms refresh timer of its first `setOptions` fired
  after the source was set, besides the load of `GaugesManager`. Fixed with `requestReportLoad()` (an automatic
  load is skipped if one started less than a second ago; a refresh by the user always loads), test added.
- **The graph toolbar could not be clicked and was black on a dark graph** (browser): the control group has
  `pointer-events: none` in the view, and the toolbar color fell back to black. The report toolbar now has
  `pointer-events: auto` and falls back to gray; test added.
- **A Repeater runs the SQL of a line as written**: `@from` in a line used by a Repeater control is an error on
  PostgreSQL (SQLite: `NULL`). By design (ADR-002, the plain Repeater routes are unchanged); the how-to says to keep
  separate lines.
- **Translations**: the design asked for English copies of the new keys in the other languages; not needed, since
  `en` is the default language of ngx-translate (design §2.8 amended).
- The *Line charts* and *Bar & Pie Charts* dialogs themselves are wider than a phone (as before); the new
  **Data source** dialog fits at 360 px. Known limitation "only the Settings and Layout dialogs are checked for small
  screens" stays.

## Addendum 2026-12-17: clearer menu

The owner found the definition menu confusing (**Data source…** next to **Add Line** / **Add Placeholder** as if
they were three choices). Design §2.7 amended: tag entries first, marked "(tag)", then **Use Repeater data…** /
**Repeater data: <data set> / <line>…**; the dialog only sets up Repeater data, and **Use tag lines** in the
report definition's menu goes back to tags; OK removes the definition's tags (owner's choice). Evidence: browser check (both menus by source, the dialog without a Tags choice, Use tag lines brings the tags
back), `report-wiring` test (entry text by source, tag entries before the source entry, Use tag lines, no `kind`
in the dialog, new keys in `en.json`); docs `HowTo-Chart-Control.md` "What a definition draws: tag lines or Repeater data"
explains tag lines, placeholders and Repeater data with an example table. Gate stays green.

## Addendum 2026-12-17: control settings

A chart fed by Repeater data is History in its settings (Show mode locked, Date range = opening period); a bar
graph's settings show **Date range** with the toolbar's periods and hide Date group and Offline. Evidence:
`report-wiring` test "control settings"; browser (editor, **Property** of the chart and of the bar graph of the test
project): the chart shows Show mode *History* locked with the note and Date range *Last 8 hours … Last week*; the
bar graph shows only Date range with the same periods and the note, no Date group or Offline; no page errors.

## Addendum 2026-12-17: sample report on a tag's history

`docs/HowTo-Chart-Control.md` "Data sources" and "Sample report: tank level per hour from a tag's history" (steps in
the app, SQL for PostgreSQL and SQLite). Evidence: the three queries run through `report-params` `compile` and
`wrapLimit` on PostgreSQL (the test database, table of the DAQ layout) and SQLite (DAQ layout with the `map`
database): 48 h of samples every 10 min gave 49 hourly rows and 3 daily rows, `@device` NULL and set. Browser, test
server with 48 h of a `Level` tag in its SQLite DAQ (history file split 0): steps 3, 4 and 6 done in the editor and
the app; **Load columns** "25 rows for the last 24 hours Parameters: from_ms, to_ms", the chart settings History /
Last day, the app loads `Level per hour` once for 24 h (25 rows) and draws the three series; no page errors.
Observed, not caused by this spec: two edits of the same view within one save round trip are refused as "changed by
another user" (the second save carries the revision of before the first).

## Remaining limitations (docs/index.md)

Open project only (also with `?project=`); one load is capped by **Rows per load** and **Time per load**; a
definition draws tags or Repeater rows, not both; scheduled PDF reports can't use Repeater data; a build before this
version shows such a chart empty.
