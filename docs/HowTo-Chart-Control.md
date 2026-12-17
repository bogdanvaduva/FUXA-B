To add a **Chart** Control to a View:: going in editor and select the View.
![](images/fuxa-chart.gif)

In **Design > Line charts** (editor Setup rail) you can define your diagrams to be attached to the chart control.
![](images/setup-charts.png)

## Data sources

A chart or graph control shows a **definition**: a **Line charts** definition for a chart, a **Bar & Pie charts**
definition for a bar or pie graph (editor **Design** rail). Each definition draws **one** of two kinds of data.
Its menu (⋮ on the definition) shows only the entries of the kind it uses.

### Tag lines (the default)

The definition draws tags: their live values and their recorded history (DAQ). Add them with:

- **Add Line (tag)** (on a graph **Add Source Tag**): a fixed tag of a device. Every control using the definition
  shows this same tag.
- **Add Placeholder (tag)**: a line with no fixed tag, only a name such as `@flow` (device **@** in the line list).
  Where the control is shown, the name is replaced by a real tag: by the tag of each item in a
  [Repeater](HowTo-Repeater.md#3-use-the-item-values-in-the-template), or by the tag of that name of the device a
  view was [opened for](HowTo-use-same-view.md). One design then shows pump 1 in one place and pump 2 in another.

A tag line draws the samples as they were recorded. For the history to exist, the tag must be recorded: **Tag
Options → Registration Enabled** (see [Record a trend](Getting-Started.md#5-record-a-trend)).

### Repeater data

The definition draws the **rows** that a [Repeater data](HowTo-Repeater.md#1-define-the-data) line returns, for
the period chosen in the control's toolbar. Use it for figures that are computed rather than recorded: an
average, minimum and maximum per hour of a tag, a volume per day, counts of alarms, production per shift, or the
figures of another system's web service. The line can be:

- a **DB line** on a **DAQ storage**: the recorded history of the tags (see the sample report below) and, on
  PostgreSQL, your own tables of the same database;
- a **DB line** on **FUXA App DB** (alarm history, recipes, scheduler) or **FUXA Project DB** (devices, tags, views);
- a **URL line**: JSON or CSV of a web service.

The SQL or the URL can use `@from`, `@to`, `@from_ms`, `@to_ms` (the period of the toolbar) and `@<field>` (a field
of the Repeater item the control is repeated in); they are bound as values, never pasted into the SQL. Details:
[Charts and graphs from Repeater data](HowTo-Repeater.md#6-charts-and-graphs-from-repeater-data-reports).

To switch a definition, choose **Use Repeater data…** at the bottom of its menu, then the data set, the line and
its columns. **The tags the definition had are removed** when you press OK. The menu then shows
**Repeater data: <data set> / <line>…** to change it and **Use tag lines** to go back to tags (starting with
none).

### Choosing

| You want, e.g. per pump | Use |
|---|---|
| Pump 1's flow tag, everywhere the control is shown | **Add Line (tag)** |
| Each pump's own flow tag, from one design in a Repeater or a shared view | **Add Placeholder (tag)** `@flow` |
| The flow of a tag averaged per hour, with its minimum and maximum | **Use Repeater data…** on the tag's history ([sample](#sample-report-tank-level-per-hour-from-a-tags-history)) |
| The daily volume of each pump, computed by a SQL query | **Use Repeater data…** with `@site` (an item field) in the line's SQL |

Placeholders and Repeater data parameters both start with `@` but are different things: a placeholder such as
`@flow` stands for a **tag**; a parameter such as `@site` or `@from` stands for a **value** inside the SQL or the
URL of a Repeater data line.

### Settings of the control

Select the control on the view and press **Property** (right panel).

| Control | With tag lines | With Repeater data |
|---|---|---|
| Chart | **Show mode**: *Realtime* (live values, the last minutes), *History* (the recorded samples of **Date range**, with the period toolbar) or *Custom* (data from a script) | **Show mode** is always *History* (locked). **Date range** is the period the chart opens with; **Refresh interval** (minutes) reloads the rows |
| Bar graph | **Date range**, **Date group** and **Offline** apply to a definition with a date-time X axis | Only **Date range**: the period the graph opens with (default *Last day*) |
| Pie graph | — | Opens on the last day |

At runtime a control with Repeater data has a toolbar: the period menu, the date range (clock icon), refresh and,
on a chart, the export of the drawn data as CSV. A small icon tells when rows were left out, when the data was cut
at **Rows per load**, or why a load failed.

## Sample report: tank level per hour from a tag's history

A tag **Level** of the device **Tank1** is recorded every minute. The report shows, per hour, its **average**,
**minimum** and **maximum** as a chart, and the **daily average** as a bar graph. A tag line could only draw the
raw samples; here the database computes the figures.

### Steps in the app

1. **Record the tag.** In **Connect → Connections**, open the tag **Level** of **Tank1**, **Tag Options**: turn on
   **Registration Enabled** and set **Save value interval (sec.)** to `60`. The history goes to the DAQ storage of
   **Settings → DAQ storage** (SQLite by default, or PostgreSQL). On PostgreSQL, give the queries a reader login
   ([DAQ storage SQL queries](Settings.md#daq-storage-sql-queries-postgresql)).
2. **Write the data line.** In **Design → Repeater data**, add a data set **Reports**; in its menu (⋮) **Add Line**:
   name **Level per hour**, type **DB**, **DAQ** = **Tank1** (the history of that device), and the SQL of your
   storage (below). Don't press **Test** for this line: it runs the SQL without the period; the chart dialog's
   **Load columns** (step 3) runs it for the last 24 hours.
3. **Make the chart definition.** In **Design → Line charts**, add (⊕) a definition **Tank level**. In its menu (⋮)
   choose **Use Repeater data…**, data set **Reports**, line **Level per hour**, and press **Load columns**: it
   shows the rows of the last 24 hours and *Parameters: from_ms, to_ms*. Fill in:
    - **Time column**: `hour`
    - **Value columns** (⊕ for each): `avg_level` label *Average*, `min_level` label *Min*, `max_level` label
      *Max*, each with its color, all on y-axis 1
    - **Refresh (s)**: `0` (load on open, on a period change and on refresh) or e.g. `300`

    Press **OK**, then **OK** in **Line charts**.
4. **Put the chart on a view.** Open the view in **Design → Views**, drag a **Chart** control from **Controls**,
   select it and press **Property**: **Chart to show** = **Tank level**. **Show mode** is *History* (locked); set
   **Date range** to *Last day*. Press **OK**.
5. **Optional: daily average as bars.** Add a second line **Level per day** to **Reports** (the daily SQL below).
   In **Design → Bar & Pie charts** add a definition **Daily level**, **Use Repeater data…**, line
   **Level per day**, **Load columns**, **Label column** `day`, value column `avg_level` label *Average*. Drag a
   **Bar graph** control onto the view, **Property** → **Graph to show** = **Daily level**, **Date range** =
   *Last week*.
6. **Save the project** and open the view in the app (`http://<server>:1881`). The chart shows the hourly figures of
   the last day; choose *Last week* in the period menu or a date range with the clock icon, press refresh, or
   export the data as CSV.

### SQL on a PostgreSQL DAQ storage

The history of all the devices is in one table: `data` (the **Table name** of the DAQ storage; `data_p_<project>`
for a project other than the default one, or the device's **DAQ table** when it has one). The value is text, `dt`
the time of the sample in milliseconds.

Level per hour:

```sql
SELECT floor(dt / 3600000) * 3600000 AS hour,
       round(avg(value::numeric), 2) AS avg_level,
       min(value::numeric) AS min_level,
       max(value::numeric) AS max_level
FROM data
WHERE devicename = 'Tank1' AND tagname = 'Level'
  AND dt >= @from_ms AND dt < @to_ms
GROUP BY 1
ORDER BY 1
```

Level per day (days of the database's time zone):

```sql
SELECT to_char(to_timestamp(dt / 1000), 'YYYY-MM-DD') AS day,
       round(avg(value::numeric), 2) AS avg_level
FROM data
WHERE devicename = coalesce(@device, 'Tank1') AND tagname = 'Level'
  AND dt >= @from_ms AND dt < @to_ms
GROUP BY 1
ORDER BY 1
```

`coalesce(@device, 'Tank1')`: put the bar graph in the template view of a Repeater whose items have a `device`
field (the device name) and each item draws its own tank; on an ordinary view `@device` is `NULL` and the graph
draws Tank1.

### SQL on a SQLite DAQ storage

Each device has its own history files: **DAQ** = **Tank1** reads the samples of Tank1 (table `data`: `dt` in
milliseconds, `id`, `value` text) and its tag names (table `map.data`: `mapid`, `name`).

```sql
SELECT (d.dt / 3600000) * 3600000 AS hour,
       round(avg(CAST(d.value AS REAL)), 2) AS avg_level,
       min(CAST(d.value AS REAL)) AS min_level,
       max(CAST(d.value AS REAL)) AS max_level
FROM data AS d
JOIN map.data AS m ON m.mapid = d.id
WHERE m.name = 'Level'
  AND d.dt >= @from_ms AND d.dt < @to_ms
GROUP BY 1
ORDER BY 1
```

The SQLite history is split into one file per **History file split** hours (**Settings → Server**, default 24) and
a query reads only the current file: for reports over more than the current day set the split to `0` (one file,
from the next start) or use a PostgreSQL DAQ storage. A device with its own **DAQ table** uses that name instead of
`data`.

The queries above were run on both databases with the server's parameter binding: 48 hours of samples every
10 minutes gave 49 hourly rows, and the daily query 3 rows.

## Repeater data in a PDF report

A **Report** (**Automate → Reports** in the editor) is a PDF built on the server and sent to its receiver: text,
tables of tag history, alarms and charts. Each item uses the period of the report's **Report scheduling**
(**Every Day**, **Every Week**, **Every Month**; **Disabled** for none), shown in the item dialog as
**Data range**. A **chart** item draws any **Line charts** definition, also one fed by Repeater data: the PDF
has the rows of the line for the report's period. The tank sample above becomes a weekly report.

- The line gets the period as `@from` / `@to` / `@from_ms` / `@to_ms`, as on a view. With **Disabled** a
  Repeater data chart uses the **last 24 hours** (a tag chart has no period then, as before). Item parameters
  (`@site`) are empty: a report has no Repeater item, so give the line a default (`coalesce(@device, 'Tank1')`).
- The report reads the definition **as it is when it runs**, not a copy: a changed line, SQL or column mapping
  appears in the next PDF without editing the report.
- The editor preview (right panel) draws what the PDF will: the chart with its rows and, below it, the notes.
- A note under the chart says what could not be drawn: no rows in the period, data cut at **Rows per load**,
  rows left out (no time or no number), a timeout or SQL error, a definition or line that no longer exists, or
  a placeholder line (`@PR`: noted and left out, its other lines drawn). The rest of the report is always
  produced. The notes are in the server's language.
- The chart image needs the plugin **Chart image for Report** (**Settings → Plugins**); without it the chart
  item is not offered. When an older version is installed the Plugins page shows **Update** for it: press it to
  install the current chart.js and chartjs-node-canvas; until then the PDF prints a note asking for the update.
- A report can show charts but no **bar or pie graph** item, and reports run only for the open project (see
  [Known limitations](index.md#known-limitations)). Only an administrator can save a report; the chart list offers
  the definitions whose lines you may read.

### The tank sample as a weekly report

1. Make the definition **Tank level** and its line **Level per hour** as in the sample above. Group by hour in
   the SQL, so a week returns 168 rows, well under **Rows per load**.
2. In **Automate → Reports** press ⊕: name it **Tank level weekly**, write the receiver's e-mail and set
   **Report scheduling** to **Every Week** (the previous week).
3. In **Content** press ⊕ → **Add Chart**: choose **Chart name** **Tank level** and a width and height. The
   dialog shows **Data range** *Last week (Monday-Sunday)*, and under the name the data set and line it draws.
4. The preview shows the chart of the previous week. Press **OK**, then save the report. The server runs it at
   the start of each period (a weekly report on Monday, a monthly one on the 1st, a daily one every day) and
   sends the PDF to the receiver.

## Machine states alongside trends

Add the numeric and state tags to the same chart in **Line charts**. Edit each state
tag and change **Series type** to **Machine state**. The series label names its lane.
Numeric trends keep their existing colors, interpolation and Y-axis settings.

Use **Add state** to map a tag value to a label, color and optional description. For
example, map `0` to **Stopped** in red, `1` to **Running** in green and `2` to
**Setup** in orange. Match the values supplied by the tag: `true`/`false` for
booleans, or `0`/`1` for tags that encode them as numbers. Values are compared as
text, so numeric `1` and string `"1"` use the same mapping. Each mapping value must
be unique. Unmapped values, including recipe names, appear as their original text
with the default state color. Hover over an interval to read its full label and
description when it is too narrow to display the text.

Each state continues until the next recorded state change. Repeated samples of the
same value form one interval. A missing sample in another series does not interrupt
the state; an explicit null value marks a gap. Millisecond timestamps are retained.

State lanes share the trend's time range: zooming or panning the trend, changing the
history range, or refreshing updates all lanes together. If mouse-wheel navigation
is enabled, it also works over the state lanes. Multiple lanes can be scrolled
vertically without reducing the numeric plot to an unreadable height.

For historical charts, enable DAQ recording for the state tags. A lane starts at
the first state sample returned for the selected range: the chart does not guess
a state before that sample. Live charts retain the last known state when older
samples leave the visible time window. Existing projects remain numeric trends
unless a series is explicitly changed to **Machine state**.

### Runnable example

Download [machine-states.fuxap](examples/machine-states.fuxap) and open it with the
editor's **Open Project** command in a separate test instance. Opening a project
replaces the currently loaded project; export your existing project first.

1. Use a build containing the machine-state chart feature.
2. Open the example, then switch to **Home**. No PLC or external device is needed.
3. Wait at least 30 seconds. The server script updates the temperature every second,
   cycles **Stopped**, **Running**, and **Setup** every 10 seconds, and alternates
   **Recipe A** and **Recipe B** every 20 seconds.
4. Check that the blue temperature trend appears above two labeled state lanes.
   Hover over a machine-state interval to see its description. Scroll the mouse
   wheel over a lane to zoom the shared time axis.
5. Reload Home. DAQ recording is enabled for all three tags and **Load old values**
   is enabled, so the recent history should reappear. The live window is two minutes.

The mappings are stored in **Line charts** → **Temperature, machine state and
recipe**. The first series is numeric; the other two use **Machine state**. The
recipe series intentionally has no mappings, demonstrating string values displayed
as their original text. In the editor, charts show preview data; use Home to check
the actual simulated values. The `updateMachineStates` server script supplies the
example values and can be disabled or removed after testing.
