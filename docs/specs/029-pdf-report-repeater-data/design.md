# Design 029 — Repeater data in PDF reports

Status: Approved 2026-12-17 with the plan (the project owner approved design, implementation and verify together:
"approved with the corrections, go ahead with the design, i also approve implementation and verify").
Plan: [plan.md](plan.md). Data model: [data-model.md](data-model.md).

## 1. Server

### 1.1 `runtime/project/repeater-rows.js` (new, ADR-001)

Moved out of `api/daq/index.js`; no Express, no request. Requires `report-params`, `repeater-url`,
`project-tables`, `prjstorage` (lazily, as `api/daq` does).

| Export | Contract |
|---|---|
| `REPORT_DEFAULTS` | `{ maxRows: 10000, timeoutSec: 15 }` (as `settings.default.js`) |
| `URL_LOAD_TIMEOUT_MS` | `10000` |
| `limits(settings)` | `{ maxRows, timeoutMs }` from `reportMaxRows` (100–1 000 000) / `reportTimeoutSec` (1–300), else the defaults. Was `_reportLimits`. |
| `dialect(daqStorage, daq)` | `daqStorage.sqlDialect(daq)` or `'sqlite'`. Was `_sqlDialect`. |
| `findLine(repeaters, repeaterId, lineId)` | `{ repeater, line }`; no `lineId` → the first line (today's rule); missing → `{ repeater, line: null }`. |
| `kindOf(line)` | `'db'` (type `db` with `daq` and `sql`), `'url'` (`repeaterUrl.isServerLine`), else `null`. |
| `queryLine(runtime, line, getProject, options)` | Was `_queryRepeaterLine`: a "FUXA Project DB" line (`PROJECT_DB_ID` / `PROJECT_PG_ID`) builds the tables from `await getProject()` and the device values; others run `daqStorage.querySql`. `options` (`{ params, timeoutMs }`) passed on only when given (the plain Repeater GET routes pass none, as today). |
| `load(runtime, line, period, access)` | `period = { from, to, item }` (ms, ms, item fields); `access = { getProject }`. DB line: compile with `itemValues(item)` + `periodValues(from, to, dialect)`, wrap with `maxRows + 1`, `queryLine` with `{ params, timeoutMs }`. URL line: substitute, `loadItems` with `min(URL_LOAD_TIMEOUT_MS, timeoutMs)`. Answers `{ rows, cut }` (rows cut to `maxRows`). Errors: rejects with `{ code, message }`: `not_found` (no loadable line), `timeout` (runner's code kept), `query_error` (DB), `load_error` (URL). |
| `serverProject(runtime)` | `getProject` for the server (report): `runtime.project.getProject(null, -1)` sanitized with `require('../../api/projects').sanitizeProjectForViewer(project, -1)` (required lazily; credentials removed). |

### 1.2 `api/daq/index.js`

- `POST /api/daq/repeater/rows`: lookup with `findLine`, `kindOf` (404 as today), `_lineAccess`, then
  `repeaterRows.load(runtime, line, { from: body.from, to: body.to, item: body.item }, { getProject })` with
  `getProject = () => projectsApi.sanitizeProjectForViewer(await runtime.project.getProject(req.userId, permission) || {}, permission)`;
  the navigation filter on the answer; errors: `timeout` → 504, `query_error` → 400, `load_error` → 502, as today.
- The plain Repeater GET routes and `/api/daq/sql/test` call `repeaterRows.queryLine` / `limits` / `dialect`
  instead of the private copies, which are removed. Answers unchanged; `test/api/reportRows.test.js`,
  `repeaterProjectDb.test.js`, `repeaterUrlServer.test.js`, `daqApi.test.js` pass unchanged.

### 1.3 `runtime/project/report-chart-rows.js` (new, ADR-002)

No dependencies. Same rules as the client's `_helpers/report-rows.ts` `toChartData` (the two files name each
other).

| Export | Contract |
|---|---|
| `PALETTE` | `['#4484ef', '#ef0909', '#00b050', '#ffd04a', '#7030a0', '#a5a5a5', '#c0504d', '#000000']` (= `REPORT_PALETTE`) |
| `parseTime(value)`, `parseNumber(value)` | as the client's |
| `isSource(source)` | as the client's `isReportSource` |
| `toChartSeries(rows, source, palette?)` | `{ series: [{ id, label, color, fill, yaxis, column }], points: [[{ x: ms, y }]], skipped }`; `points[i]` belongs to `series[i]`; order and skipped count equal to `toChartData` (whose `x` is seconds). |

### 1.4 `runtime/project/index.js`

New `getCharts()` → `data.charts || []`, exported like `getRepeaters`.

### 1.5 `runtime/jobs/report.js`

- `create(property, runtime, deps)`: optional `deps = { imageGenerator, repeaterRows }` for tests; defaults are
  the modules.
- `_getDateRange(range)` unchanged. New `_reportPeriod(range)` for Repeater data: `none` → `{ begin: now − 24 h,
  end: now }`, else `_getDateRange(range)`; the line gets `from = begin`, `to = end + 1` (exclusive end, so
  `dt < @to_ms` covers the last millisecond of the period).
- `_chartOf(item)` (ADR-003): `def = runtime.project.getCharts?.().find(c => c.id === item.chart?.id)`.
  `isSource(def?.source)` → `{ kind: 'source', chart: def }`; else `isSource(item.chart?.source)` (definition
  gone or no longer a source while the copy is) → `{ kind: 'missing' }` when `def` is absent, else
  `{ kind: 'tags', chart: def }`; else `{ kind: 'tags', chart: item.chart }`.
- `_getChartContent(item)` → `{ stack: [image?, ...notes] }`, never rejects for data or image problems:
  - **tags**: lines whose `device === '@'` or whose `id` starts with `@` are placeholders: left out of
    `getNodesValues` and of the image, one note each. The other lines as today (same ids, same values, same
    image configuration).
  - **source**: `findLine(runtime.project.getRepeaters(), source.repeater, source.line)`; not loadable →
    note *not found*. Else `repeaterRows.load(runtime, line, { from, to, item: {} }, { getProject:
    repeaterRows.serverProject(runtime) })`; `toChartSeries`; notes for cut, skipped, no rows, `timeout`, other
    errors (the message, at most 200 characters).
  - **missing**: note *not found*.
  - image: `imageGenerator.createImage(chartItem, values, layout)`; `null` / thrown → note *no image*.
- Notes are pdfmake text `{ text, style: [{ fontSize: max(6, size − 2), color: '#a33', alignment: item.align }] }`,
  translated with `runtime.localization.translate(runtime.settings.language, 'report-chart-…', { chart, … })`
  (no `localization` → the English text of §3). The PDF header and the other items are unchanged.
- `getChartImage(item, values)` (preview route): for a **source** chart loads the rows as above and answers
  `{ image, notes }`; for tag charts keeps the sample values and answers `{ image, notes: [] }` (placeholders
  noted). The route maps it (§1.7).

### 1.6 `runtime/jobs/helper/image-generator.js`

- `createImage(chartItem, values, layout?)` (today's signature when `layout` is absent: identical
  configuration). `layout = { series, range: { begin, end } }` for a source chart:
  - datasets from `series` (label, `borderColor` color, `backgroundColor` fill, `fill: !!fill`, `yAxisID:
    'y' + yaxis`, `data: values[i]` as `{ x: Date, y }`, `borderWidth: 1`, `spanGaps: false`);
  - `yAxes`: one per used axis number, ids `y1`…`y4`, 1 and 3 left, 2 and 4 right;
  - `xAxes[0]`: time, `ticks.min/max` = the period, `time.unit` = `'hour'` when the period is at most 2 days
    (display `HH:mm`), else `'day'` (`DD/MM/YYYY`).
- New pure `configuration(chartItem, values, layout?)` (what `createImage` renders), exported for tests.

### 1.7 `api/resources/index.js` — `GET /api/resources/generateImage`

`param` as today. With `notes=1` in the query the answer is JSON `{ image: base64 | null, notes: string[] }`;
without it the answer is the base64 text as today (an older client). Errors unchanged.

## 2. Client

- `_services/resources.service.ts` `generateImage(item)`: sends `notes=1`, returns `Observable<{ image, notes }>`
  (`responseType: 'json'`).
- `reports/report-editor`:
  - `checkImages` keeps `{ image, notes }` per chart id; `getPdfContent` puts the image (when any) and the notes
    (same style as the server) — the preview shows what the PDF will.
  - The cache key becomes `chart.id + '|' + range`; a range change reloads.
  - `onSchedulingChanged` also sets the `range` of chart items (it did for tables and alarms only; a chart
    created with one scheduling kept that range after it changed).
- `report-item-chart`: unchanged list (an administrator gets every definition, AC-7). With a source, a hint under
  the chart name: `report.chart-source-hint` "Repeater data: <data set> / <line>, the rows of the report's period".

## 3. Messages (server, `client/src/assets/i18n/<lang>.json` → `server`)

| Key | en |
|---|---|
| `report-chart-not-found` | Chart '{{chart}}': its definition or its Repeater data line no longer exists. |
| `report-chart-timeout` | Chart '{{chart}}': the data took longer than the time per load and was not drawn. |
| `report-chart-failed` | Chart '{{chart}}': the data could not be loaded ({{reason}}). |
| `report-chart-cut` | Chart '{{chart}}': only the first {{count}} rows are drawn (Rows per load). |
| `report-chart-skipped` | Chart '{{chart}}': {{count}} rows were left out (no time or no number). |
| `report-chart-no-rows` | Chart '{{chart}}': no data in this period. |
| `report-chart-placeholder` | Chart '{{chart}}': the line '{{line}}' is a placeholder and has no tag in a report. |
| `report-chart-no-image` | Chart '{{chart}}': the image could not be drawn (plugin Chart image for Report). |

`en` and `ro` get all keys; the other languages fall back to English (server rule). Client key
`report.chart-source-hint` in `en.json` (and `ro.json`).

## 4. Tests

| Test | What |
|---|---|
| `server/test/runtime/repeaterRows.test.js` | `limits`, `findLine`, `kindOf`; `load` on a SQLite DAQ stub: compiled SQL and bound `from_ms` / `to_ms` / item values; cut; `timeout` / `query_error` / `not_found`; URL line substitution; `serverProject` removes credentials. |
| existing `test/api/reportRows.test.js` and Repeater route tests | unchanged, pass |
| `server/test/runtime/reportChartRows.test.js` | `toChartSeries`: times (s, ms, text, local text, Date), numbers, series pivot, colors, y-axis clamp, skipped |
| `server/test/runtime/reportRepeaterChart.test.js` | real `report.js` + PDF: source chart → loader called with the item's period (day, week, month; none = 24 h; exclusive end) and the **current** definition; notes for each case; a failing load doesn't fail the PDF; placeholders noted and left out; tag chart → `getNodesValues` and the image called exactly as before; `getChartImage` → `{ image, notes }` |
| `server/test/runtime/reportImageConfig.test.js` | `configuration`: tag chart identical to today's; source: datasets, axes ids and sides, unit by period |
| `client/test/report-chart-rows-parity.test.cjs` | client `toChartData` vs server `toChartSeries` on shared fixtures |
| `client/test/report-editor-preview.test.cjs` | `generateImage` sends `notes=1`; preview content has image + notes; scheduling change updates chart ranges and reloads |

## 5. Docs

`docs/HowTo-Chart-Control.md` (new section *Repeater data in a PDF report*, using the tank sample as a weekly
report), `docs/HowTo-Repeater.md` (pointer), `docs/Code-Architecture.md` (`repeater-rows.js`,
`report-chart-rows.js`, `getCharts`, the generateImage `notes=1`), `docs/index.md` Known limitations (report
charts need the plugin; no bar graphs in reports; reports only for the open project), CHANGELOG Unreleased, spec
028 PRD non-goal note pointing to 029, AGENTS.md notes and baselines.

## 6. Amendment 2026-12-17: chart plugin upgrade (ADR-005)

### 6.1 `runtime/plugins/index.js`

- Registry: `chart.js` `4.5.1`, `chartjs-node-canvas` `5.0.0` (group `chart-report`).
- `isOutdated(plugin)`: registry plugin, exact `x.y.z` `version`, installed `current` with a lower major → true.
  `getPlugins()` entries carry `outdated`.
- `addPlugin`: installs when not installed **or outdated**. For the `chart-report` group it installs the group's
  registry packages in the order `chart.js`, `chartjs-node-canvas` (each when missing or outdated), and records
  every package it installed (`{ record: true }`). Both the update and the group install happen only for an
  install asked from the Plugins page (`{ record: true }`): loading the installed plugins at start (`init`,
  `ensureInstalled`) never installs or updates anything, so an outdated plugin stays as it is until the admin
  presses **Update**.
- `createRuntimeService` gets `allowScripts: ['canvas']`.

### 6.2 `runtime/plugins/npm-runtime-service.js`

`options.allowScripts` (names): before every install, the runtime `package.json` gets
`allowScripts[name] = true` for each (kept: other entries and fields). After an install, the modules of that
package already loaded are dropped from `require.cache`, so the next report loads the new version without a restart.

### 6.3 Client `plugins/plugins-list`

`_helpers/plugin-actions.ts`: `pluginNeedsUpdate(plugin)` = installed and `plugin.outdated`; `pluginInstallEnabled`:
the install button is enabled for a missing dynamic plugin or an outdated one and reads **Update**
(`dlg.plugins-update`), with the note `dlg.plugins-outdated`. After installing a `chart-report` plugin the list is
loaded again (the server updated both packages).

### 6.4 `runtime/jobs/helper/image-generator.js` (replaces §1.6)

- `configuration(chartItem, values, layout)`: `layout = { series: [{ label, color, fill, yaxis }], range: { begin,
  end } }` for **every** chart; `values[i]` the points of `series[i]` (`{ x: ms | Date | text, y }`, x read with
  `parseTime`, points without a time or a number dropped). Without `layout` (legacy `getChartImage`), the
  layout is built from `chartItem.chart.lines` and `values` by line id.
- chart.js 4: `type: 'line'`, `animation: false`, `plugins.legend` bottom with `font.size = size`,
  `elements.point.radius = 0`, datasets with `borderColor`, `backgroundColor` = fill, `fill: !!fill`,
  `borderWidth: 1`, `spanGaps: false`, `yAxisID: 'y' + yaxis`, `parsing: false`; `scales.x` linear,
  `min`/`max` = the period, `afterBuildTicks` = `ticksFor(begin, end)`, tick label `HH:mm` (and `DD/MM` at
  midnight) up to 2 days, else `DD/MM/YYYY`; `scales.y1`… one per used axis, 1 and 3 left, 2 and 4 right.
- `ticksFor(begin, end)`: whole local hours every 1, 2, 3, 4, 6 or 12 hours, or whole local days every 1, 2, 7 or
  14 days, the first step that gives at most 12 ticks.
- `createImage(chartItem, values, layout, loadModule)`: loads `chart.js` first; major below 4 → rejects
  `{ code: 'plugin_outdated' }`; then `chartjs-node-canvas`, renders 1200 × 900. Without the plugin → `null`.

### 6.5 `runtime/jobs/report.js`

Tag charts pass a layout too (series from the lines, the item's period); `plugin_outdated` → note
`report-chart-plugin-outdated`: "Chart '{{chart}}': update the plugin Chart image for Report on the Plugins page
to draw this chart."
