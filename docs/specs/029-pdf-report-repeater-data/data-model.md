# Data model 029 — Repeater data in PDF reports

No stored shape changes. A report saved before this spec is read unchanged; a report saved after it can be read
by an older server (which draws the chart from the copy's tag lines, as before).

## 1. Report chart item (stored, unchanged)

```json
{ "type": "chart", "align": "left", "size": 14, "range": "week", "width": 500, "height": 350,
  "chart": { "id": "<chart definition id>", "name": "...", "lines": [ ... ], "source": { ... } } }
```

- `chart` is the copy made in the report editor. `chart.id` names the definition (`project.charts[]`).
- `range`: `none` | `day` | `week` | `month` (`ReportDateRangeType` keys). For Repeater data `none` = the 24 hours
  before the run (ADR-004).
- `chart.source` (spec 028 `ReportSource`, may be in the copy): only used to tell *missing* from *tags* when the
  definition is gone (design §1.5). What is drawn comes from the **current** definition (ADR-003).

## 2. Period given to the line

| `range` | `@from_ms` | `@to_ms` (exclusive) |
|---|---|---|
| `day` | yesterday 00:00:00.000 | today 00:00:00.000 |
| `week` | Monday 00:00 of last week | this Monday 00:00 |
| `month` | the 1st of last month 00:00 | the 1st of this month 00:00 |
| `none` | run time − 24 h | run time |

`@from` / `@to` are the same instants as local date-time text (`report-params.periodValues`); item fields
(`@site`, `@device`) are unset (`NULL` / empty).

## 3. Preview answer (`GET /api/resources/generateImage?param=…&notes=1`)

```json
{ "image": "<base64 PNG or null>", "notes": ["Chart 'Tank level': 3 rows were left out (no time or no number)."] }
```

Without `notes=1`: the base64 text, as before.

## 4. Loader result (`repeater-rows.load`)

`{ rows: object[], cut: boolean }`, or a rejection `{ code: 'not_found' | 'timeout' | 'query_error' | 'load_error', message }`.

## 5. Chart series (`report-chart-rows.toChartSeries`)

```json
{ "series": [{ "id": "avg_level", "label": "Average", "color": "#4484ef", "fill": null, "yaxis": 1, "column": "avg_level" }],
  "points": [[{ "x": 1765926000000, "y": 41.2 }]],
  "skipped": 0 }
```

With a series column: `id` = `<series value>|<column>`, label `<series value>` (one value column) or
`<series value> <label>`.
