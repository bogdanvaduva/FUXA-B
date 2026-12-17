# Data model 028 — Charts and bar graphs fed by Repeater data

Status: Approved 2026-12-17 with the design.

## 1. Project: `Chart.source`, `Graph.source`

Stored in the project with the chart (`hmi.charts[]`) and graph (`hmi.graphs[]`) definitions. Absent = *Tags*.

```ts
interface ReportSource {
    type: 'repeater';
    repeater: string;            // id of the Repeater data set (project.repeaters[].id)
    line: string;                // id of its line
    axis: string;                // column of the axis (Chart: time; Graph: label)
    series?: string;             // column whose values split the values into series
    values: ReportValueColumn[]; // at least one
    refreshSec?: number;         // 0/absent = no timer; else >= 10
}

interface ReportValueColumn {
    column: string;              // numeric column
    label?: string;              // default: the column name; '@TextID' translated like chart labels
    color?: string;              // line / bar border
    fill?: string;               // bar / area fill
    yaxis?: number;              // Chart only, 1-4, default 1
}
```

Example (bar per day per pump):

```json
{ "id": "g1", "name": "Flow per day", "type": 0, "sources": [],
  "property": { "xtype": "value" },
  "source": { "type": "repeater", "repeater": "r_flow", "line": "l_day", "axis": "day", "series": "pump",
              "values": [ { "column": "m3", "label": "m³", "color": "#1f77b4", "fill": "#1f77b480" } ] } }
```

## 2. Server settings (`mysettings.json` `serverSettings`, `settings.js`)

| Key | Type | Range | Default | Applies |
|---|---|---|---|---|
| `reportMaxRows` | integer | 100 – 1,000,000 | 10000 | next start |
| `reportTimeoutSec` | integer | 1 – 300 | 15 | next start |

## 3. `POST /api/daq/repeater/rows`

Request:

```json
{ "repeater": "r_flow", "line": "l_day", "from": 1764540000000, "to": 1767218399999,
  "item": { "@device": "P-101", "@name": "Pump 1" } }
```

- `from`, `to`: milliseconds; both or neither.
- `item`: placeholder values (`@name` or `name` keys); only scalar values are used (design §1.1).
- Any other key (e.g. `sql`, `url`) is ignored.

Answers:

| Status | Body |
|---|---|
| 200 | `{ "rows": [ { … } ], "count": 31, "cut": false }` |
| 400 | `{ "error": "query_error", "message": "…" }` |
| 403 | `{ "error": "unauthorized_error", "message": "Unauthorized!" }` |
| 404 | `{ "error": "not_found", "message": "…" }` |
| 502 | `{ "error": "load_error", "message": "…" }` (URL line) |
| 504 | `{ "error": "timeout", "message": "stopped after 15 s" }` |

## 4. `POST /api/daq/sql/test` with `report`

Request `{ "daq": "…", "sql": "…", "report": true }`; answer `{ "count", "rows", "params": ["from", "to", "device"] }`.

## 5. Parameters in a line

| Name | SQLite value | PostgreSQL value |
|---|---|---|
| `@from`, `@to` | `'2026-12-01 00:00:00'` (server local time) | `'2026-12-01 00:00:00+02:00'` |
| `@from_ms`, `@to_ms` | `1764540000000` | `1764540000000` |
| `@<field>`, `@<field>.<sub>` | the item value or NULL | the item value or NULL (a use with `IS` cast to the value's type, design §1.1) |

## 6. Client (not stored)

```ts
interface ReportRows { rows: any[]; count: number; cut: boolean; error?: string; }
interface ReportSeries { id: string; label: string; color: string; fill?: string; yaxis: number; }
interface ReportDataset { label: string; data: (number | null)[]; color: string; fill?: string; }
```
