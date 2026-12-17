# Plan 029 — Repeater data in PDF reports

Status: Approved 2026-12-17 by the project owner ("approved with the corrections, go ahead with the design, i also
approve implementation and verify"); the AC-7 and AC-10 corrections below are applied to the PRD. PRD:
[prd.md](prd.md) (approved 2026-12-17 with the proposals of Q-1 to Q-4).

This plan is about architecture only: which parts change, where the code goes and the decisions behind it.
Contracts, field names and message shapes come in `design.md` and `data-model.md` (Phase 3).

## What exists

- **PDF reports** are built on the server by `runtime/jobs/report.js` (pdfmake), run by `runtime/jobs` on the
  active server for the **open project** only (one `jobsMgr`, started by `startProcessing()`; project runtimes
  don't run reports). A chart item keeps a **copy** of its chart definition (`item.chart`); `_getChartContent`
  reads the DAQ history of each `chart.lines[].id` for the item's period (`_getDateRange`) and
  `helper/image-generator.js` draws it.
- The chart image needs the optional plugin **Chart image for Report** (`chartjs-node-canvas` 3.2.0, chart.js 2
  configuration). Without it the report editor doesn't offer chart items (`chartImageAvailable$`).
- The editor's preview of a chart item calls `GET /api/resources/generateImage` (admin), which draws the
  definition with **random sample values** (`_getSampleValues`).
- **Repeater rows with parameters** (spec 028) are loaded only by `POST /api/daq/repeater/rows` in
  `api/daq/index.js`: line lookup, access check, `report-params.js` compile and row-cap wrap, the SQL runners with
  `{ params, timeoutMs }`, the URL loader, the limits (`reportMaxRows`, `reportTimeoutSec`). Part of it
  (`_queryRepeaterLine`, `_reportLimits`, `_sqlDialect`) is private to that router and takes the request.
- **Rows → chart data** (`toChartData`, `parseTime`, `parseNumber`, series pivot, colors) is a client helper
  (`_helpers/report-rows.ts`); the server has no copy.

## Approach

1. **One line loader on the server** (ADR-001). The loading part of the rows route moves into a runtime module
   that takes the line, the period, the item values and *who asks* (a request's permission, or the server). The
   route keeps its access and navigation checks and calls the module; the report calls it as the server.
2. **The row rules on the server** (ADR-002). A server module with the rules of `toChartData` turns rows into
   series. A client test runs both on the same fixtures so they can't drift, like `scale-settings` and
   `server-settings`.
3. **The report uses the current definition** for Repeater data (ADR-003, PRD Q-2): by the id of the item's copy
   it looks up the project's chart; with a `source` it loads rows, otherwise it runs today's tag path on the copy,
   unchanged.
4. **Messages and period** (ADR-004): what went wrong is printed under the chart as text; period *none* means the
   last 24 hours for Repeater data (Q-3); the time axis unit follows the period length.

Tag-line charts, tables, alarms and text take no new path (FR-10).

## Parts

| Part | Where | Change |
|---|---|---|
| Line loader | new `server/runtime/project/repeater-rows.js` | `load(line, { from, to, item }, { requester })` → `{ rows, cut }` or an error with `code` (`timeout`, `query_error`, `load_error`, `not_found`). Moved from `api/daq`: dialect, limits, compile + wrap, the runners, the URL loader. Requester *server*: a "FUXA Project DB" line reads the project sanitized as for an administrator (no credentials, ADR-001). |
| Rows route | `server/api/daq/index.js` | `POST /api/daq/repeater/rows` keeps lookup, `_lineAccess` and the navigation filter, and calls the loader; same answers as today (its tests unchanged). |
| Row rules | new `server/runtime/project/report-chart-rows.js` | `toChartSeries(rows, source)`: the rules of the client's `toChartData` (time parsing, numbers, series pivot, palette, y-axis 1–4, skipped count), x in ms. No dependencies. |
| Report | `server/runtime/jobs/report.js` | `_getChartContent`: current definition by id; with `source` → loader + row rules for the item's period, else today's code. Message line(s) under the image (ADR-004). `_getDateRange` unchanged; *none* → last 24 h for Repeater data only. `getChartImage` (preview) loads real rows for a source chart. |
| Image | `server/runtime/jobs/helper/image-generator.js` | Accepts the series of a source chart (label, color, fill, y-axis): one y-axis per used axis number (chart.js 2 `yAxes` ids), time unit from the period span (hour up to 2 days, else day). Tag charts get exactly today's configuration. |
| Preview | `server/api/resources/index.js` (`generateImage`), client `report-item-chart`, `report-editor` | The route passes the item as today; for a source chart the image has real rows. The client sends the item's `range` (already in the item) and shows the message text the server returns with the image (design decides the shape). |
| Client model | `_models/report.ts` | No new field: `ReportItemChart.chart` keeps the copy; its `source` (if any) travels with it as today. |
| Docs | `docs/HowTo-Chart-Control.md` (reports section), the reports how-to, `docs/Code-Architecture.md`, `docs/index.md` Known limitations, CHANGELOG, spec 028 PRD non-goal note | FR-11. |

## Permissions

Only administrators save project items (`POST /api/projectData` checks `haveAdminPermission`), so only an
administrator can put a chart in a report, and an administrator passes every line's access check
(`checkPermission` with `-1` / `255`). The rule of FR-5 (only an engineer who may read the line can use it)
therefore holds with no new check. The report's loads run as the server (no requester), without the navigation
filter, which filters per reader and has no reader here. The PDF goes to the report's receivers, as tag history
does today.

## Several servers

Reports run on the active server (HA) for the open project, as today; the loader reads the open project's lines
and storages, the same ones the rows route uses there. With horizontal scaling the jobs run where
`startProcessing()` runs; the loader uses no device data, only storages and URLs, so it needs no worker
forwarding. Project runtimes don't run reports (unchanged; see the PRD correction of AC-10).

## Testing

- Server (mocha, dependency maps): the loader (DB line with bound period, URL line, timeout, cut, unknown line,
  server requester on a Project DB line), the rows route unchanged, the row rules, `report.js` (source chart →
  loader called with the item's period and current definition; tag chart → today's path; messages in the
  document definition; *none* → 24 h), the image configuration (axes, unit; tag chart unchanged).
- Client (`node --test`): parity of `report-rows.ts` `toChartData` and the server's `toChartSeries` on shared
  fixtures; the preview message.
- Real check: a SQLite DAQ storage with recorded samples, the sample line of the chart how-to, a weekly report run
  by hand (**Execute**), the PDF opened and its chart compared with the view's chart; with the plugin installed.

## Risks

- **The chart plugin is optional and old** (chart.js 2). Without it there is no chart in any report, as today.
  The new code must not need a newer chart.js.
- **Moving the loader** touches a route that views use; its existing tests stay unchanged and must pass.
- **Long reports**: each chart item is one load with the time limit; a report with many items takes up to items ×
  limit. Accepted: reports run in the background.

## PRD corrections (for approval)

- **AC-7** says an engineer outside the line's access groups is not offered the definition. Only administrators
  can save a report, and they may read every line, so there is no such engineer. Proposed AC-7: "Only an
  administrator can save a report with such a chart (existing check); an administrator is offered every chart
  definition, Repeater data included."
- **AC-10** says a report of project B reads the line of project B. Reports run only for the open project
  (project runtimes don't run reports, before and after this change). Proposed AC-10: "The report reads the lines
  and storages of the open project, on the active server."

## ADRs

- [ADR-001](adr/ADR-001-shared-line-loader.md) One line loader for the rows route and the reports
- [ADR-002](adr/ADR-002-row-rules-on-server.md) The row rules copied to the server, held equal by a test
- [ADR-003](adr/ADR-003-current-definition.md) Current definition for Repeater data, the copy for tags
- [ADR-004](adr/ADR-004-messages-and-period.md) Messages as text in the PDF; period *none* = last 24 h

## Amendment 2026-12-17: the chart plugin on Node 22 (ADR-005)

Found in the real check: the plugin **Chart image for Report** was pinned to `chartjs-node-canvas` 3.2.0 and
`chart.js` 2.9.4; it pulls `canvas` 2.11.2, which has no binary for Node 22 (404 for Windows; Linux would have to
compile it with the Cairo headers, which neither Docker image has). No PDF report could draw a chart on the
supported Node version. Also, report charts loaded the plugin with a plain `require`, which doesn't search
`<userDir>/_pkg` where plugins are installed (fixed: the plugin manager's `require`). The owner chose to upgrade
the plugin within this spec.

| Part | Where | Change |
|---|---|---|
| Registry | `runtime/plugins/index.js` | `chart.js` 4.5.1, `chartjs-node-canvas` 5.0.0 (`canvas` 3, precompiled for Windows, Linux and macOS). An installed plugin whose major version is below the registry's is **outdated**; installing a chart plugin installs both, `chart.js` first (the other order is refused by npm, peer conflict). |
| Install scripts | `runtime/plugins/npm-runtime-service.js` | The runtime `package.json` gets `"allowScripts": { "canvas": true }` (npm 12 runs only approved install scripts; `canvas` downloads its binary in its install script; other npm versions ignore the field). |
| Plugins page | client `plugins/plugins-list` | **Update** on an outdated plugin. |
| Image | `runtime/jobs/helper/image-generator.js` | chart.js 4 configuration for tag and Repeater data charts: a numeric time axis (no date adapter needed) with ticks at whole hours or days of the period; an old chart.js (below 4) → error `plugin_outdated` → note in the PDF. |
