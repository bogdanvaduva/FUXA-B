# Verify report 029 — Repeater data in PDF reports

Date: 2026-12-17. Gate: **green**, approved in advance by the project owner ("approved with the corrections, go
ahead with the design, i also approve implementation and verify"). Amendment ADR-005 (chart plugin on Node 22)
approved by the owner ("Upgrade in spec 029").

## Runs

| Check | Result |
|---|---|
| Server `npm test` with `FUXA_TEST_PG` and `FUXA_TEST_REDIS` (Windows, Node 22.23.3, npm 12.2.0) | 2216 passing, 2 pending, 0 failing. The spec 029 tests: `Repeater rows loader` (7), `Report chart rows` (5), `Report chart image configuration` (5), `PDF report charts from Repeater data` (10), `Report calendar range endpoints` (7), plugin install/update tests labelled `spec 029` (4). The 2 pending are the slow IPv4/IPv6 host read and the QuestDB integration test (as before). |
| Client `node --test test/*.test.cjs` (Playwright Chromium installed) | 296 passing, 0 failing. The spec 029 tests: `report-chart-rows-parity` (2), `report-editor-preview` (6), `plugins-update` (2). |
| ESLint on the 8 changed TS files of the spec | clean (exit 0) |
| Angular production build (`npm run build`) | clean (only the pre-existing tsconfig / CommonJS warnings); `client/dist` and the version 1.3.7-3633 committed as the Build commit f7de5f56 |
| Docs | relative links and anchors of the changed pages checked by script (mkdocs is not installed here): 0 broken |
| Real check (AC-12), Node 22.23.3 / npm 12.2.0 | `npm-runtime-service` installed `chart.js@4.5.1` then `chartjs-node-canvas@5.0.0` into a temp user dir from the registry; the runtime `package.json` has `allowScripts.canvas = true`; the loader sees chart.js 4.5.1; the real `image-generator.createImage` drew a weekly chart (3 series, y-axes 1 and 2) as a 46 600-byte PNG |

## Acceptance criteria

| AC | Evidence | Result |
|---|---|---|
| AC-1 A report chart on a Repeater data definition, previous week: 3 series with labels and colors over the 7 days | `PDF report charts from Repeater data` "loads the line of the current definition for the previous week, exclusive end, as the server"; `Report chart image configuration` "one dataset per series with its color, fill and y-axis; points read as numbers in ms", "ticks: whole hours or days of the period, at most 12, labelled in local time"; `Report chart rows` "one series per value column, with its label, color, fill and y-axis; skipped rows counted" | Pass |
| AC-2 `@from_ms` / `@to_ms` of the item's period as bound values | `Repeater rows loader` "binds the period and item values, wraps with the row cap and passes the time limit"; `PDF report charts from Repeater data` "day and month periods; none = the 24 hours before the run"; `Report calendar range endpoints` (final millisecond of day, week, month); PostgreSQL DAQ "spec 028: binds the values of a chart load and stops it at its time limit" | Pass |
| AC-3 Series column: one series per distinct value | `Report chart rows` "a series column: one series per value in row order, the column color on the first only"; parity "the server copy gives the client series, points (x in ms) and skipped count"; client `report-rows` "chart: a series column gives one line per value, in the order of the rows" | Pass |
| AC-4 A changed line or column mapping is used by the next report without editing it | `PDF report charts from Repeater data` "uses the definition as it is now, not the copy kept in the report" | Pass |
| AC-5 A failing, timing-out, empty, cut or missing line: the chart item and its message, the rest of the PDF produced | `PDF report charts from Repeater data` "prints a note for each problem and still produces the PDF", "notes in the server language, English when a key is missing"; `Repeater rows loader` "rejects with timeout, query_error and not_found", "cuts at the row cap" | Pass |
| AC-6 A placeholder line: the PDF says it has no tag, the other lines drawn | `PDF report charts from Repeater data` "a tag chart reads its tags as before; a placeholder line is left out with a note" | Pass |
| AC-7 Only an administrator saves a report; an administrator is offered every definition | Existing check by inspection: `server/api/reports/reports.service.ts` refuses a non-admin group on the report writes (lines 91, 116); client `report-editor-preview` "the chart item dialog names the data set and the line of a Repeater data definition" (the list is not filtered for an admin). No automated test of the route check (it has none, before this spec either) | Pass (inspection) |
| AC-8 The editor preview shows the rows of the line | `PDF report charts from Repeater data` "preview: real rows and notes for a Repeater data chart, sample values for a tag chart"; client `report-editor-preview` "generateImage asks for the notes and answers JSON", "the preview content: the image, then a note line per note with the PDF style", "the preview key holds the definition and the period" | Pass |
| AC-9 Reports without Repeater data: the same PDF content; existing report tests pass | Every pre-existing report test passes in the suite (`Report mail completion`, the report params and image tests); `PDF report charts from Repeater data` "a runtime without getCharts (older stubs) keeps the copy"; `Report chart image configuration` "without a layout (older callers): the lines of the chart, values by line id, range from the points" | Pass |
| AC-10 The lines and storages of the open project, on the active server | `Repeater rows loader` "serverProject: a FUXA Project DB line reads the project without credentials"; the report job runs in the jobs manager of the open project (unchanged); noted in Known limitations | Pass |
| AC-11 Docs of FR-11; suites at their baselines plus the new tests | Commit 25bcbc42: `HowTo-Chart-Control.md` "Repeater data in a PDF report" and "The tank sample as a weekly report", `HowTo-Repeater.md` pointer, `Code-Architecture.md`, `index.md` Known limitations, `CHANGELOG.md`, `Components.md`, the spec 028 PRD non-goal note, AGENTS.md notes and baselines; server 2216 / client 296, 0 failing | Pass |
| AC-12 Node 22: the plugin installs and draws; Update for the old one; a note before the update | Real check above; `spec 029` plugin tests "the chart plugin is chart.js 4 + chartjs-node-canvas 5; an older major is outdated", "installing either chart package updates both, chart.js first, and records them", "a missing chart plugin installs both; an up-to-date one installs nothing", "the manager approves the install script of canvas"; `PDF report charts from Repeater data` "the old plugin (chart.js 2): a note asks to update it, the report is produced", "the image renderer is loaded through the plugin manager (<userDir>/_pkg)"; client `plugins-update` "Install is enabled for a missing dynamic plugin and for an outdated one, never for an up-to-date one", "the card shows Update and the note for an outdated plugin, and reloads the list after a chart plugin install" | Pass (the HTTP install from the Plugins API itself was not exercised; the same service was used) |

## Findings during verification

- **An old build was left uncommitted**: the working tree had a client build stamped 1.3.7-3628 (older than
  three later commits and without the TASK-006 client changes). Rebuilt and committed as the Build commit
  f7de5f56 (1.3.7-3633).
- **The shell reports code 1 for the server suite**: npm writes its notice to stderr, which Windows PowerShell
  turns into a `NativeCommandError`; mocha itself reports 2216 passing and 0 failing and exits 0 when run
  directly (checked with one test file). Not a test failure.
- The chart image in the report is drawn by the upgraded plugin (chart.js 4): a tag chart's image looks like a
  chart.js 4 chart (FR-10 amended, first paragraph of the CHANGELOG entry).

## Review after the gate (2026-12-18)

- **Points in row order**: the image configuration tells chart.js the data is sorted (`parsing: false`,
  `normalized: true`), but `image-generator` kept the order of the rows, so a line whose SQL has no
  `ORDER BY` (or a URL in another order) would draw a zigzag. The points of each series are now sorted by time;
  test "points in time order whatever the order of the rows" in `Report chart image configuration`.
- **Failed preview kept**: the report editor cached a failed chart preview as an empty one, so it never asked
  again until the item changed. A failed request is no longer kept.
- **Update path checked for real** (Node 22.23.3, npm 12.2.0): from `chart.js@2.9.4` + `chartjs-node-canvas@3.2.0`
  the two installs in the order of `addPlugin` (chart.js 4.5.1 first: npm only warns about the old peer, then
  chartjs-node-canvas 5.0.0 with `allowScripts.canvas`) leave a working renderer that draws a PNG.
- Server suite without PostgreSQL/Redis: 2083 passing, 113 pending, 0 failing; client 296 passing.

## Remaining limitations (docs/index.md)

Bar and pie graphs are not report items; reports run only for the open project; a report chart needs the
**Chart image for Report** plugin, and an outdated one prints a note until it is updated from the Plugins page.
