# ADR-001 — The data source lives on the chart definition; the control keeps the period

Status: Accepted 2026-12-17 (approved with the plan).

## Context

A Chart or Graph control on a view does not hold its lines: it names a **Line chart** or a **Bar & Pie chart**
defined once in the project (Setup → Design; `hmi.charts`, `hmi.graphs`, models `Chart` / `Graph`). The
definition holds the lines (tags, labels, colors, y-axes); the control (gauge property) holds the look and the
period (chart range, graph `lastRange`, offline/refresh).

The source and its column mapping could go on either.

1. **On the control.** Each control on each view would repeat the data set, line and columns; two views showing
   the same report would be set up twice and drift apart.
2. **On the definition.** The mapping sits where the lines sit today: a *Repeater data* definition is a report
   ("Flow per day per pump") that any view can show. The control stays as it is.

## Decision

Option 2. `Chart` and `Graph` get an optional `source`; without it the definition is *Tags* and behaves as
today. The value columns of a *Repeater data* source take the place of the tag lines (label, color, y-axis as a
line has them). The control keeps the period, the toolbar and the look; for a Graph with a *Repeater data*
source the toolbar also gets the period picker (PRD FR-3).

The PRD's AC-1 ("the property dialogs … offer the source") is met by the definition dialogs (Line charts,
Bar & Pie charts), which are where a chart's data is chosen today.

## Consequences

- One report definition, many views; item parameters (PRD FR-4) make it per item.
- A Line chart definition cannot mix tag lines and data columns (PRD Q-4, out of scope).
- Older builds ignore `source` and see a definition without lines: an empty chart, no error (PRD FR-12).
