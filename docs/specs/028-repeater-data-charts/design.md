# Design 028 — Charts and bar graphs fed by Repeater data

Status: Approved 2026-12-17 (the project owner approved design, tasks, implementation and verify in advance with
the plan). PRD: [prd.md](prd.md), plan: [plan.md](plan.md), data model: [data-model.md](data-model.md).

## 1. Server

### 1.1 `runtime/project/report-params.js` (new, no dependencies)

```js
compile(sql, values, dialect)      // -> { text, params, names }
wrapLimit(text, limit)             // -> 'SELECT * FROM (\n<text>\n) AS q LIMIT <limit>'
periodValues(fromMs, toMs, dialect)// -> { from, to, from_ms, to_ms }
itemValues(item)                   // -> { <name>: string | number | boolean } (others dropped)
substituteUrl(url, values)         // -> url with every @name replaced by encodeURIComponent(value ?? '')
names(sql, dialect)                // -> the parameter names found, in order of first use
```

**Tokenizer** (one pass, `dialect` = `'sqlite'` | `'postgres'`). Copied unchanged:

- `'…'` with `''` inside; on PostgreSQL also `E'…'` / `e'…'` with backslash escapes;
- `"…"` with `""` inside; on SQLite also `` `…` `` and `[…]`;
- `-- …` to the end of the line, `/* … */` (not nested);
- on PostgreSQL, dollar quotes `$tag$ … $tag$` (`tag` empty or a name).

A **parameter** is `@` followed by `[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*`, where the character
before `@` is not `@` or `[A-Za-z0-9_]`, and the character after the name is not `@`. `@@`, `@>`, `@-`, `@ x`
are left as they are.

Every parameter becomes `?N` (SQLite) or `$N` (PostgreSQL), numbered by first use of the name; the same name
reuses its number. `params[N-1]` = `values[name]`, or `null` when missing. On PostgreSQL every use followed
(after spaces) by `IS` is cast, because PostgreSQL types a parameter where it is first used and `IS NULL` gives
no type: `::timestamptz` for `from`/`to`, `::bigint` / `::double precision` / `::boolean` for a number / boolean
value, else `::text` (found while implementing TASK-002: a cast only when every use is `IS` still failed for
`@device IS NULL OR device = @device`).

**Values**:

- `from` / `to`: local date-time of the server, `YYYY-MM-DD HH:MM:SS` (SQLite) or `YYYY-MM-DD HH:MM:SS+HH:MM`
  (PostgreSQL, offset of that instant); `from_ms` / `to_ms`: integers.
- `itemValues(item)`: for each key of `item` (names `@x` or `x`, the leading `@` removed): string, finite number
  and boolean kept; an object, or a string that is JSON of an object, is flattened into `key.sub` (depth 3, scalar
  leaves); everything else dropped. Names that do not match the parameter pattern are dropped.
- The period names win over item fields of the same name.

**`wrapLimit`** removes trailing spaces and `;` first. Newlines around `text` keep a final `-- comment` inside.

### 1.2 Runners

New optional last argument `options = { params, timeoutMs }` (no options: today's behaviour, unchanged):

| Runner | Change |
|---|---|
| `storage/sqlite/index.js` `query(sql, options)` | `db.all(sql, params, cb)`; `setTimeout(db.interrupt, timeoutMs)`. |
| `daqstorage.queryTables(tables, sql, options)` | Same on the in-memory database (after `PRAGMA query_only`). |
| `daqstorage._queryAppDb(sql, options)` | Same on its in-memory database. |
| `daqstorage.querySql(id, sql, options)` | Passes the options to `node.query` / `_queryAppDb`. |
| `storage/postgresql/index.js` `query(sql, options)` | `{ text, values: params, queryMode: 'extended' }`; `statement_timeout` = `min(reader.statementTimeout or 30 s, timeoutMs)`. Sets `this.sqlDialect = 'postgres'`. |
| `project/storage/postgres` `queryAsReader(sql, tables, options)`, `prjstorage.queryAsReader` | Same as the PostgreSQL DAQ query. |

A query stopped by the limit rejects with `err.code = 'timeout'` (SQLite `SQLITE_INTERRUPT`, PostgreSQL `57014`,
mapped in the runner) and the message `stopped after <s> s`.

`daqstorage.sqlDialect(id)` (new): `'postgres'` for `PROJECT_PG_ID` and for a node with `sqlDialect ===
'postgres'`, else `'sqlite'`.

### 1.3 `POST /api/daq/repeater/rows` (`api/daq/index.js`)

Request body (JSON): see data-model §3. Steps:

1. Find the data set and line in `runtime.project.getRepeaters()` (`line` id; without it the first line). A
   missing line, a DB line without `daq`/`sql`, or a URL line not loaded by the server → `404`.
2. `_lineAccess(req, res, line, repeater)` (new helper, now also used by the two GET routes): `checkGroupsFnc`,
   expired token, line permission (`403`), navigation filter flag.
3. Limits: `maxRows = settings.reportMaxRows` (default 10000), `timeoutMs = settings.reportTimeoutSec × 1000`
   (default 15 s).
4. DB line: `dialect = daqStorage.sqlDialect(line.daq)`; `values = { ...itemValues(body.item), ...periodValues(
   body.from, body.to, dialect) }` (period only when both are finite numbers, `from <= to`); `compile`, then
   `wrapLimit(text, maxRows + 1)`; run through `_queryRepeaterLine(req, line, { params, timeoutMs })` (it passes
   the options to the runner chosen today).
5. URL line loaded by the server: `values` with the URL dialect (`'sqlite'` date form); `loadItems({ ...line,
   url: substituteUrl(line.url, values) }, { timeoutMs: min(10000, timeoutMs) })`; items not an array → `[]`.
6. Navigation filter as in the GET routes; then `cut = rows.length > maxRows`, `rows = rows.slice(0, maxRows)`.
7. Answer `200 { rows, count: rows.length, cut }`. Errors: query `400 { error: 'query_error', message }`,
   `err.code === 'timeout'` → `504 { error: 'timeout', message }`, URL load `502 { error: 'load_error' }`.
   Every error is logged with the line name.

`POST /api/daq/sql/test` takes an optional `report: true`: the SQL is compiled with the last 24 h as period and
no item values, wrapped with `TEST_MAX_ROWS + 1`, and the answer adds `params: names(sql)`. Without `report` it
is unchanged.

### 1.4 Settings

`reportMaxRows` (integer 100–1,000,000, default 10000) and `reportTimeoutSec` (integer 1–300, default 15) are new
keys of `GROUPS.server` in `runtime/server-settings.js` (`DEFAULTS`, `RANGES`, the integer list of `validate`),
in `settings.default.js` (version bumped) and in the client `_helpers/server-settings.ts` (`SERVER_RANGES`,
`SERVER_GROUPS`, the form, `SERVER_NUMBER_FIELDS`). Server tab: a "Reports" row with both fields.

## 2. Client

### 2.1 Models

`_models/report-source.ts` (new): `ReportSource`, `ReportValueColumn` (data-model §1). `Chart.source?` and
`Graph.source?` of that type. A definition with a `source` keeps `lines` / `sources` (empty) so older code that
iterates them still works.

### 2.2 `_helpers/report-rows.ts` (new, pure)

```ts
toChartData(rows, source): { series: ReportSeries[], lines: { x: number[], y: number[] }[], skipped: number }
toGraphData(rows, source, pie: boolean): { labels: string[], datasets: ReportDataset[], skipped: number }
itemParams(placeholderValues): Record<string, string | number | boolean>
periodOf(from: number, to: number): { from: number, to: number }
substituteUrl(url, values)             // same rule as the server (one test compares them)
toCsv(series, lines): string           // header 'time;<labels>', one row per x, ISO local time
```

- **Chart axis**: a number < 1e11 is seconds, otherwise milliseconds; a string is parsed as a date
  (`YYYY-MM-DD HH:MM[:SS]` read as local time, ISO with offset as given); a `Date`-like object with `getTime`.
  x is returned in **seconds** (uPlot). Rows without a valid x are skipped.
- **Values**: a number, or a string that is a finite number; anything else is skipped (the row counts once in
  `skipped` if all its values were skipped).
- **Series**: without `series`, one series per value column (`id = column`). With `series`, one per (series value
  × value column), id `<series value>|<column>`, label `<series value>` (one value column) or `<series value> <label>`,
  colors: the value column color for the first, then `Utils.lineColor` in turn.
- **Graph**: labels in order of first appearance of the axis value; without `series` one dataset per value column;
  with `series` one per series value, `null` where a label has no row. **Pie**: labels = axis values, one dataset
  from the first value column (series ignored).

### 2.3 `_services/report-data.service.ts` (new, `providedIn: 'root'`)

```ts
load(source: ReportSource, from: number, to: number, item?: Record<string, any>): Observable<ReportRows>
```

- DB lines and server URL lines: `POST /api/daq/repeater/rows` (data-model §3).
- URL lines loaded by the browser: `RepeaterUtils.getItems({ ...line, url: substituteUrl(line.url, values) })`
  with the same values (`itemParams` + period), items not an array → `[]`, cut at 10,000 (the client cannot read
  the server setting before login; the same default).
- Errors are returned as `ReportRows` with `error` (`not-allowed` for 403, `timeout` for 504, else the message).

### 2.4 Chart control (`chart-uplot`)

- `setReport(source: ReportSource, item: Record<string, any>)` (called by `GaugesManager` instead of `addLine`
  for a chart with `source`).
- `onDaqQuery()` (period change, refresh, `setInitRange`): when `report` is set, `loadReport()` instead of the DAQ
  chunks. `loadReport()` cancels the previous load, shows loading, keeps the drawn data until the answer.
- On the answer: if the series ids changed, rebuild the series (`setOptions(opt, true)` + `addLine` per series,
  label, color, y-axis of its value column); then `setCustomValues(lines)` and `setXScala(from, to)`.
- Interval: `source.refreshSec` (minimum 10) starts a timer on view, cleared in `ngOnDestroy`.
- Toolbar note (`report-note`, a small `info` / `warning` icon with a tooltip): "data cut at N rows", "N rows left
  out", "not allowed", or the error message. Nothing when all is fine.
- Export: the toolbar's existing export button, for a report chart, downloads `toCsv()` of the drawn data
  (`<chart name>.csv`); for tag charts it stays as today.

### 2.5 Graph controls (`graph-bar`, `graph-pie`)

- `setReport(source, item)` like the chart. `onRefresh()` loads the rows itself instead of emitting `onReload`
  when `report` is set (`GaugesManager` still subscribes for tag graphs).
- Bar: `barChartLabels` / `barChartData` from `toGraphData(rows, source, false)`; pie: `pieChartData` from
  `toGraphData(rows, source, true)`; decimals and data labels as today.
- Toolbar (`graph-toolbar`), only for a report graph: the period menu (the chart's `ChartRangeType` list, default
  `last1d`; the graph `lastRange` when set) and the date-range dialog of the chart (`DaterangeDialogComponent`),
  the refresh button, the note icon. Tag graphs keep today's toolbar.

### 2.6 Item values

`GaugesManager.initRepeaterGauge(…, itemSignals, itemValues?)` and `initElementAdded(…, itemSignals, itemValues?)`;
the chart and graph branches pass `itemValues ?? parent?.placeholderValues` to `setReport`. The Repeater passes
`RepeaterComponent.getPlaceholderValues(item)`.

### 2.7 Editor

- `editor/report-source/report-source.component` (new dialog, declared with `ChartConfigComponent`), opened from a
  new menu entry **Data source…** of a chart in Line charts and of a graph in Bar & Pie charts.
  *Amended 2026-12-17 (owner's choice, the menu read as three equal choices):* the tag entries come first and
  read **Add Line (tag)** / **Add Placeholder (tag)** (a graph keeps **Add Source Tag**); the source entry is last,
  under a separator, and reads **Use Repeater data…** on a tag definition and **Repeater data: <data set> /
  <line>…** on a report definition (keys `report.source-menu`, `report.source-menu-change`, `report.menu-tag`).
  The dialog only sets up Repeater data (no *Tags* / *Repeater data* choice any more, FR-1 is met by the menu):
  a report definition's menu has **Use tag lines** (`report.menu-use-tags`), which removes `source`. OK in the
  dialog empties the definition's tags (`chart.lines = []`, `graph.sources = []`, owner's choice), so Use tag lines
  starts with none.
  *Amended 2026-12-17 (owner's choice):* control settings. **Chart** (`chart-property`): when the chosen definition
  has a `source`, `onChartChanged` sets `type = history` and a `lastRange` key of `ChartRangeType` (default
  `last8h`); the Show mode field is disabled with the note `report.chart-mode-hint`; an older Realtime/Custom
  setting is corrected when the panel opens (Custom drew the time axis as raw numbers). **Bar graph**
  (`graph-property`): for such a definition **Date range** lists `ChartRangeType` (the toolbar's periods; default
  `last1d`, read by `initialReportRange`), **Date group** and **Offline** are hidden, note `report.graph-range-hint`.
- Fields: source (*Tags* / *Repeater data*); data set; line; **Load columns** (DB line: `RepeaterUtils.testSql(daq,
  sql, true)` — admins — showing the parameters found and the columns of the first row; URL line: the items of
  `RepeaterUtils.getItems`); axis column; series column (optional); value columns (add / remove: column, label,
  color, fill, y-axis 1–4 for a chart); refresh interval in seconds (0 = off, else ≥ 10). Column fields are
  `mat-autocomplete` over the loaded columns and accept typed names.
- OK writes `source` (or removes it for *Tags*). The definition's list panel shows the value columns and "Repeater
  data: <data set> / <line>" instead of the tag lines when `source` is set; *Add line* entries are hidden.
- Dialog layout per spec 023 ADR-004 (`.form-row`, `fw-*`), draggable by its title (spec 024).

### 2.8 Translations

New keys under `report.*` in `en.json`: source labels, field names, notes, errors. (Amended at implementation:
no English copies in the other languages; `SettingsService` sets `en` as the default language, so ngx-translate
already shows the English text for a key a language lacks.)

## 3. Compatibility

- No `source` → the code paths of today (chart `addLine`, graph `onReload` + `getDaqValues`).
- Older builds: a definition with `source` and no lines draws nothing, keeps `source` in the project JSON (unknown
  keys are kept by the editors, checked by a test on the project save path).
- The GET Repeater routes and the line Test without `report` answer as before (their tests unchanged).

## 4. Tests

| Area | Test |
|---|---|
| `report-params.js` | `server/test/runtime/reportParams.test.js`: strings, quoted names, comments, dollar quotes, `E''`, `[ ]` on SQLite only, `@@`/`@>`/`@ x`, repeats, `IS NULL` cast, dotted names, wrap with `;` and `--`, period formats with offset, URL encoding, injection strings stay values. |
| Runners | `server/test/storage/reportQuery.test.js`: SQLite DAQ / project tables / App DB bound values, timeout (a recursive CTE), cap; PostgreSQL DAQ and `queryAsReader` with `FUXA_TEST_PG`. |
| Endpoint | `server/test/api/reportRows.test.js` (harness of `repeaterProjectDb.test.js`): rows, period, item, 403, 404, cut, 504, injection, SQL in the body ignored, navigation filter, URL line with substitution (stub fetch), Test with `report`. |
| Settings | `server-settings` tests extended; `client/test/server-settings.test.cjs` compares the new ranges. |
| Client helper | `client/test/report-rows.test.cjs`: axis forms, skipped counts, series pivot, graph labels order, pie, item params, URL rule equal to the server, CSV. |
| Wiring | `client/test/report-wiring.test.cjs` (source checks like the existing wiring tests): chart/graph branches, item values passed by the Repeater and the view, editor menu entry, translations present. |
| Browser | Playwright check of the worked report on a SQLite DAQ: bar per day per pump, period change, item view, cut note (verify report). |
