# PRD 028 — Charts and bar graphs fed by Repeater data

Status: Approved 2026-12-17 by the project owner ("approved with the proposals, go ahead with the plan"), with the
proposals of Q-1 to Q-5 as written. AC-13 changed with the plan (approved 2026-12-17: rows of the open
project only, as other Repeater rows). Request: "What about having Chart and Bar Graph the ability to show data
from repeater to get reports from history", then, of the proposed readings, "Rows as chart data": a Chart or
Graph takes the rows of a Repeater data set as its points.

## Problem

A Chart and a bar or pie Graph today draw **tags** only: live values, and the DAQ history of those tags. A
Repeater data set can already read any SQL query (on a DAQ storage or the project database) or a JSON/CSV
address, but its rows can only be repeated as views, never drawn. Reports from history therefore cannot be made
without code:

1. **A report is a question, not a tag.** "Flow per day this month", "energy per shift", "running hours per
   pump", "alarms per area last week" are sums and counts over history. The bar Graph can only sum a tag per
   hour or per day; anything else (per shift, per pump, from a production table, from another system) is out
   of reach.
2. **The data is already there.** Plants keep production, batch and energy tables next to the DAQ data, and the
   engineer can already write the SQL for them in a Repeater DB line, test it and protect it with permissions.
3. **The workaround is a script.** The Chart's "custom" mode draws what a server script sends: the engineer
   writes and maintains code for every report, and the script runs without the line's permissions.

## Users

- **Engineers** who design report screens in the editor and know (or are given) the SQL or the address of the
  data.
- **Operators and managers** who open the report at runtime, pick the period and read, compare or export the
  figures.

## Goals

- An engineer can choose a Repeater data line as the data of a Chart or a Graph and say which columns are the
  axis and which are the values, without writing code.
- At runtime the reader picks the period of the report, and the query is run for that period.
- One report screen can be reused: the same chart, opened from a Repeater item or a map point, shows that
  item's figures.
- Charts and graphs made before this change behave exactly as before.

## Non-goals

- PDF reports (the scheduled Reports of the server). A later spec may put these charts in them (Q-5). Done in
  spec 029 ([`029-pdf-report-repeater-data`](../029-pdf-report-repeater-data/prd.md)).
- Writing data: the lines stay read-only.
- A visual query builder: the engineer writes the SQL or the address, as in a Repeater line today.
- Mixing tag lines and data lines in the same chart (Q-4).
- Live updates of the rows by the database (push). The chart reloads when asked or on a timer (FR-7).

## Functional requirements

- **FR-1 Data source.** A Chart and a Graph (bar and pie) have a **data source**: *Tags* (today's behaviour,
  the default) or *Repeater data*. With *Repeater data* the engineer picks a data set and one of its lines; DB
  lines and URL lines (JSON or CSV) can be used.
- **FR-2 Column mapping.** The engineer says which column of the rows is:
  - the **axis**: a time for a Chart (a date-time or a number of milliseconds/seconds), a label for a Graph
    (text, number or date shown as text, in the row order of the query);
  - the **values**: one or more numeric columns, each with its own label, color and (Chart) y-axis, like the
    lines of a Chart today;
  - optionally a **series** column: one line or bar group per distinct value of that column (e.g. one bar per
    pump from rows `day, pump, m3`), with colors given in turn.
  The editor offers the column names of the line (from a test run of the line) and the engineer can also type
  them.
- **FR-3 Report period.** With *Repeater data* the Chart and the Graph keep their period selection at runtime
  (last hour/day/3 days/week/month and a from–to date range). The chosen period is given to the line as two
  **parameters, from and to**, that the SQL or the address can use where it needs them (e.g. `WHERE dt >=
  @from AND dt < @to`). A line that does not use them runs unchanged.
- **FR-4 Item parameters.** In a view opened from a Repeater item, a map point or a Panel, the fields of that
  item can be used as parameters of the line the same way (e.g. `@device`), so one report view serves every
  item. Outside an item, a missing parameter is empty (Q-3).
- **FR-5 Safe parameters.** A parameter is always passed as a value, never pasted into the SQL text, so a
  value cannot change the query. In an address it is encoded as a query value. The SQL and the address
  themselves always come from the saved project, never from the browser, as today.
- **FR-6 Permissions.** The line's own permission (groups and roles, spec 014) applies: a reader who may not
  read the line sees the chart empty with "not allowed", and the rows never reach the browser. The control's
  own permission applies as for any control.
- **FR-7 Loading.** The rows are loaded when the view opens, when the period changes, with the chart's refresh
  button, and, if the engineer sets one, every N seconds/minutes. While loading the chart shows that it is
  loading; old figures stay until the new ones arrive.
- **FR-8 Bad data.** A row whose axis is not a time (Chart) or whose value is not a number is left out, and the
  number of left-out rows is shown on hover of a small mark, not as an error. A query error or a timeout shows
  a short message in the chart (the full error goes to the server log, admins see it in the line's Test).
- **FR-9 Limits.** A load returns at most a set number of rows (Q-2) and stops after a set time; when cut, the
  chart says that the data was cut.
- **FR-10 Reading the figures.** The Chart and the Graph keep their tooltip, legend, data labels and export:
  the export gives the rows as drawn (axis, series, values) as CSV.
- **FR-11 Several servers.** On a server set with gateways, project runtimes (`?project=`) or horizontal
  scaling, the rows are read by the server that serves the view, for the project of the view, as Repeater
  rows are today.
- **FR-12 Compatibility.** A Chart or Graph saved before this change has source *Tags* and behaves as before.
  A project with *Repeater data* charts opened by an older build shows those charts empty, with no error and
  no loss of the setting when the new build saves it again.
- **FR-13 Docs.** The Repeater and Chart how-tos explain the data source with a worked report (flow per day for
  the chosen month, one bar per pump), and the reports limits are listed.

## Acceptance criteria

- **AC-1** The property dialogs of the Chart and of the bar and pie Graph offer the source *Tags* / *Repeater
  data*; *Repeater data* lists the data sets and their lines (DB and URL). (FR-1)
- **AC-2** A bar Graph on a DB line `SELECT day, m3 FROM ...` with axis `day` and value `m3` draws one bar per
  row, in the row order, with the label of the row. (FR-2)
- **AC-3** The same line with rows `day, pump, m3` and series `pump` draws one group per day with one colored
  bar per pump; the legend lists the pumps. (FR-2)
- **AC-4** A Chart on a line returning `dt, pressure, flow` (dt a time) draws two lines on the time axis, each
  with its label, color and y-axis. (FR-2)
- **AC-5** Changing the period to "last week" and then to a from–to range runs the line with those from/to
  values (checked on the rows returned) and redraws. A line that does not use from/to returns the same rows
  for every period. (FR-3)
- **AC-6** A report view opened from two Repeater items with `@device` in its SQL shows each item's figures.
  (FR-4)
- **AC-7** A from/to or item value such as `'; DROP TABLE x; --` is read as a value: the query returns no rows
  or an error message, and the database is unchanged. A changed SQL sent by the browser is ignored. (FR-5)
- **AC-8** A user outside the line's groups gets "not allowed" in the chart and the response carries no rows.
  (FR-6)
- **AC-9** The rows reload on open, on a period change, on refresh and on the set interval; the old figures
  stay while loading. (FR-7)
- **AC-10** Rows with a text value or no time are left out and counted; a SQL error shows the message in the
  chart and is logged on the server. (FR-8)
- **AC-11** A line returning more rows than the limit is drawn up to the limit with the "data was cut" note; a
  query slower than the time limit is stopped with a message. (FR-9)
- **AC-12** Tooltip, legend, data labels and CSV export work on a *Repeater data* chart; the CSV holds the rows
  as drawn. (FR-10)
- **AC-13** The rows are those of the open project's line, as other Repeater rows (also in a view opened with
  `?project=`, listed as a known limitation); on a scaled cluster a front answers the request. (FR-11)
- **AC-14** Existing charts and graphs (client regression tests, a project made before this change) behave as
  before; a *Repeater data* chart loaded by the previous build is empty without error and keeps its settings
  when saved by the new build. (FR-12)
- **AC-15** The how-tos have the section and the worked report; CHANGELOG and Known limitations are updated.
  (FR-13)

## Open questions (for approval)

- **Q-1 Parameter names.** Proposal: `@from` and `@to` (the period, as date-times in the server's time zone,
  also as `@from_ms` / `@to_ms` milliseconds) and `@<field>` for item fields, the same `@` names as the item
  placeholders of views. Is that how you want to write them?
- **Q-2 Row limit.** Proposal: 10,000 rows and 15 s per load, set per server in Settings. Enough for your
  reports?
- **Q-3 Parameters outside an item.** Proposal: a missing item parameter is empty (NULL), so one SQL can serve
  "all pumps" and "this pump" (`WHERE @device IS NULL OR device = @device`). Or should the chart refuse to load?
- **Q-4 Mixed charts.** Should a later spec allow tag lines and data lines in one chart (e.g. the live flow over
  last month's average)? Proposal: out of scope now.
- **Q-5 PDF reports.** Should the scheduled PDF Reports get these charts next (a follow-up spec)?
