# Repeater

The **Repeater** control repeats a template **view** once for every item of a data source. It turns a single
designed view into a list, a table, a gallery or a dashboard — for example one card per machine, one row per
order, or one marker per site.

Each item is rendered from the view selected as the template, so you design the item once and the Repeater
creates one copy per data item, with that item's values and live tag values.

![](images/repeater-runtime.png)

*A Repeater showing one card (the template view "Tank card") for every row of a DB line, with the live tag value.*

## 1. Define the data

Open the editor Setup rail and go to **Design > Repeater data**. Create a data set with a name
and add one or more **lines** to it. Every line is a source of items; a Repeater control uses one data set.

![](images/setup-repeater-data.png)

Select the data set to see its lines; click a line to edit it, or use the data set menu (⋮) to add a line.

![](images/repeater-data.png)

A line has a **name** and a **type**:

### URL line (JSON or CSV)

- **URL** — an absolute `http(s)` address, or a path relative to the bSCADA server (for example a path served by a
  configured reverse proxy). GitHub *blob* page addresses are automatically converted to the raw file.
- **Data type** — `JSON` or `CSV`.
  - CSV is parsed with the first row as the header; the delimiter (comma, semicolon or tab) is detected.
- **Properties** — comma-separated list of item fields to pass to the template. When empty, every field of the
  item is available (e.g. all columns of a DB row).
- **Path** (JSON only) — dotted path to the items inside the JSON document, for example `data` or `result.items`.
  When empty the whole JSON document is used.
- **Load on the server** — the bSCADA server fetches the URL instead of the browser. The URL can then stay on a
  network only the server reaches (or behind a firewall that admits only the server), and the server applies the
  line's **Access** setting and, for the line of the layout menu, the per-row filter before any row reaches the
  browser. The URL saved in the project is used, never one sent by the browser. Only absolute `http(s)` URLs
  (relative paths are resolved by the browser only); the server waits up to 10 s and reads up to 10 MB.

### DB line (SQL)

- **DAQ storage** — a DAQ storage that can run SQL queries, or one of the **FUXA Project DB** entries that follow
  the selected project storage. On a PostgreSQL DAQ storage the query needs the `daqstore.reader` login (see
  [Settings](Settings.md#daq-storage-sql-queries-postgresql)):
  - **FUXA Project DB (SQLite)** — the project as SQL tables in a temporary in-memory database, SQLite syntax.
  - **FUXA Project DB (PostgreSQL)** — the project as temporary tables in a read-only transaction with a separate
    reader login, PostgreSQL syntax, together with your own tables of the same database.
- **SQL** — a read-only query; **every row is one item**. The query runs on the server from the saved project.
- **Test** — admins can run the SQL that is not saved yet and see the row count and the first rows, or the SQL
  error.

![](images/repeater-data-line.png)

*A DB line on the FUXA Project DB: one item for every tag named "Tank …", with its name, device and live tag.*

The tables and columns of the FUXA Project DB, the reader login and the PostgreSQL details are described in
[Project storage migration → Repeater queries on the project database](storage-migration.md#repeater-queries-on-the-project-database).

## 2. Add the Repeater control

1. Select the **Repeater** control in the editor toolbar and draw it in the view.
2. In the control properties choose:
   - **Data** — the data set defined above (or **New** to create one).
   - **Repeater data property to show** — the item field used to identify/show the item (for example its name).
   - **Content view** — the view used as the template for every item.
3. Configure the **Layout**:
   - **Direction** — `column` or `row`.
   - **Wrap** — wrap items onto the next line.
   - **Gap** — space between items in pixels.
   - **Justify** and **Align** — flex box alignment of the items.
   The default (column, no wrap, no gap) shows the items as a plain vertical list.

![](images/repeater-property.png)

*The Repeater settings: data set "Tank levels", template view "Tank card", items in a row that wraps, 16 px gap.
The editor shows the items of the saved data.*

In the example the template view "Tank card" has a text `@name`, a text `@device` and a Value control bound to
`@tag`, the `tag` column of the query (see below).

## 3. Use the item values in the template

Inside the template view, the fields of the current item are available, and a template control can be bound to
them so that every item shows its own values:

- With a **URL** line, the fields are the keys of the JSON object / CSV columns (or the list in **Properties**).
- With a **DB** line, the fields are the columns of the SQL row.

Live tag values work per item: a tag entry (`{ id, name, value, timestamp }`) is bound to the live value, so a
gauge with tag `@tags.Level` shows the live value of the tag of that item.

A **Chart** (or bar **Graph**) in the template view draws the tags of each item too. Its lines are placeholder
tags (device **@** in the chart's line list); every item replaces them with its own tags:

- a line named `tags.PR` (`@tags.PR`) is the field path, as for a gauge;
- a line named `PR` (`@PR`) is the tag named PR inside the item's tag field (for example the `tags` column of
  `d.tagList AS tags`).

Example, a pressure line under each pump's gauge: make the template view taller, add a Chart control under the
gauge, choose a chart whose line is `@PR`, and enable DAQ on the PR tags so the chart also shows the time before
the page was opened. A line that names no tag of the item is left out of that item's chart.

The FUXA Project DB also exposes `devices.tagList` (its entries are live tags in the Repeater) and
`tags.tagValue`, `tags.timestamp` and `tags.tag`.

## 4. Clicks open the view named by the item (a menu)

A click event on a control inside the template view opens its configured destination and passes
the item's fields to it as `@field` placeholders. The destination can also **come from the item**:
set the event destination to exactly `@field` (no fixed view) and clicking the item opens the view
whose id **or name** is that field's value. This applies to the navigation actions — open view,
open window, open dialog, open card and set view in panel. A fixed destination, or a field the
item does not have (or an empty value), behaves as before: a fixed view opens, a missing field
opens nothing.

That makes a database-driven menu (or per-equipment/per-site navigation) a Repeater:

1. Keep the menu in a table, one row per entry, with the label and the target view, e.g.
   `fuxa_menu(label, view, ord)` in the project PostgreSQL database, readable by the reader login
   of the *FUXA Project DB (PostgreSQL)* node.
2. Add a DB line `SELECT label, view FROM fuxa.fuxa_menu ORDER BY ord`.
3. Design the template view with one button: text `@label`, and a click event **open view** whose
   destination is `@view` (in the event editor, the destination's *item field* button switches the
   view list to a text input).
4. Put a Repeater with that template in the host view, laid out as a row.

Every entry then shows its label and opens its own view; adding a row to the table adds a menu
entry, no view redesign. The opened view still receives all item fields as placeholders. (This
pattern builds a menu *inside a view*; to feed the shared **layout side menu** itself, see
section 5 below.)

## 5. Feed the layout side menu from a data set

The **layout navigation side menu itself** can come from a Repeater data set — no host view or
Repeater control needed. In the editor, **Layout → Navigation** tab, set **Menu items from data**
to a data set (and a data line, when the set has several; the first line is the default). At
runtime every row of that line becomes one side-menu item, with the same options a static menu
item has in the editor:

| Row column | Menu item option | Notes |
|---|---|---|
| `text` (aliases `label`, `name`, `title`) | label | translated like static item texts |
| `view` (aliases `page`, `view_name`) | target view | view id, view **name**, `[link]` or `[alarms]` |
| `link` (aliases `url`, `href`) | link address | used when `view` is `[link]` |
| `icon` | icon | Material icon name |
| `image` (alias `img`) | image | image resource path |
| `permission` | access (group mode) | numeric group bitmask |
| `permissionRoles` (aliases `roles`, `role`) | access (role mode) | `{show:[],enabled:[]}` object or JSON string, or a comma-separated role list → `enabled` |
| `id` + `parent` | submenu | a row whose `parent` is another row's `id` becomes its child (one level, like static items); orphans/cycles stay top-level |
| `children` | submenu | alternatively, a nested array of rows |

Column names are matched case-insensitively, separators ignored (`parent_id` = `parent`), and row
order is preserved — put the ordering in the SQL `ORDER BY`. Items are filtered by the signed-in
user's permissions exactly like static items (a row can carry `permission`/`permissionRoles`;
filtered-out parents take their children with them). For a **DB** line, and a **URL** line with
**Load on the server**, the server applies the same filter before answering: the rows of the items a
user may not open are not sent to that user, so they can't be read through the API either (only for
the line that feeds the menu; other lines answer all their rows). A URL line without **Load on the
server** is fetched by the browser from its URL, so there the filter is only in the browser and
whoever can open the URL reads all its rows. When a data set is chosen, a successful load
**replaces** the static list (zero rows = empty menu); if the data set or its query fails, the
static items edited in Layout remain as fallback. The menu is fetched when the layout is applied
(project load), so save the project after changing a query, and a project reload refetches it.

## 6. Charts and graphs from Repeater data (reports)

A **Line chart** and a **bar or pie graph** can draw the rows of a data line instead of the history of tags: the
sums and counts you keep in your own tables (volume per pump per day, alarms per area, production per shift), or
the figures of another system's web service. The rows are loaded for the period of the chart's toolbar, and in a
view repeated per item (or opened from an item) for that item.

1. Write the line (DB or URL) so that it returns one row per point or bar. In the SQL, or in the URL, these
   parameters are replaced:

    | Parameter | Value |
    |---|---|
    | `@from`, `@to` | the period of the toolbar, local time of the server (`YYYY-MM-DD HH:MM:SS`; on PostgreSQL with its UTC offset) |
    | `@from_ms`, `@to_ms` | the same in milliseconds |
    | `@<field>` | a field of the Repeater item (or of the view opened from it), e.g. `@device`; `@tags.PR` for a field inside an object |

    In SQL the values are **bound parameters**, never pasted into the text, so a value such as
    `'; DROP TABLE x; --` is only a value. A field the item doesn't have is `NULL`, so one line can serve "all
    pumps" and "this pump": `WHERE @device IS NULL OR device = @device`. In a URL the values are URL-encoded.
2. Open **Design → Line charts** (or **Bar & Pie charts**), open the menu of a definition and choose
   **Use Repeater data…**. Pick the data set and the line, press **Load columns** (it runs the line
   for the last 24 hours and lists the parameters it found and the columns of the rows), then fill in:
    - **Time column** (chart) or **Label column** (graph): the x axis. A time can be milliseconds, seconds,
      `YYYY-MM-DD HH:MM:SS` (local time) or ISO text.
    - **Series column** (optional): its values split the rows into series, e.g. one bar per pump.
    - **Value columns**: the numbers drawn, each with its label, color, fill and, on a chart, its y-axis.
    - **Refresh (s)**: reload every N seconds (0 = only on open, period change and refresh; at least 10).
3. Put the chart or graph on a view as usual. The menu entry is now **Repeater data: <data set> / <line>…**;
   The tags the definition had are removed; **Use tag lines** in the same menu goes back to tags, starting with none.
   In the control's settings, a **chart** with such a definition is always **Show mode: History** (the field is
   locked) and its **Date range** is the period it opens with; **Refresh interval** (minutes) also reloads the rows.
   A **bar graph**'s **Date range** offers the same periods (8 hours, 1 day, 3 days, 1 week; default 1 day);
   **Date group** and **Offline** don't apply and are hidden. A pie graph opens on the last day. How Repeater data
   differs from **Add Line** and **Add Placeholder**:
   [Data sources](HowTo-Chart-Control.md#data-sources).

At runtime the toolbar's period menu, the date range (clock icon) and refresh reload the rows; the figures drawn
stay until the new rows arrive. A chart's export button downloads the drawn data as CSV. A small icon in the
toolbar tells when rows were left out (no time or label, or no number), when the data was cut at the
**Rows per load** limit, or why a load failed (not allowed, time limit, SQL error). Both limits are server
settings (**Settings → Server**, [Charts from Repeater data](Settings.md#server)).

The rows come from the line of the **saved** project and go through the same checks as the Repeater's: the
line's **Access** groups (a user outside them sees "not allowed" and gets no rows), and the browser never sends
SQL or a URL.

A report on the recorded history of a tag (average, minimum and maximum per hour), with every step in the app and
the SQL for PostgreSQL and SQLite, is in
[Sample report: tank level per hour](HowTo-Chart-Control.md#sample-report-tank-level-per-hour-from-a-tags-history).

The same charts in a scheduled **PDF report** (the report's period instead of the toolbar's, with a note under
the chart for what could not be drawn): [Repeater data in a PDF report](HowTo-Chart-Control.md#repeater-data-in-a-pdf-report).

### Worked report: volume per pump per day

A PostgreSQL DAQ storage (or **FUXA App DB**) has a table `pump_volume (ts timestamptz, site text, pump text, m3
numeric)`. A DB line **Volume per day** on it:

```sql
SELECT to_char(date_trunc('day', ts), 'YYYY-MM-DD') AS day, pump, sum(m3) AS m3
FROM pump_volume
WHERE ts >= @from AND ts < @to
  AND (@site IS NULL OR site = @site)
GROUP BY 1, pump
ORDER BY 1, pump
```

(On SQLite: `strftime('%Y-%m-%d', ts / 1000, 'unixepoch', 'localtime') AS day` for a time in milliseconds,
and `ts >= @from_ms AND ts < @to_ms`.)

In **Bar & Pie charts** add a definition **Volume**, **Use Repeater data…**, the line
**Volume per day**, **Load columns**, label column `day`, series column `pump`, value column `m3` with the
label `m³`. A bar graph with this definition draws one group of bars per day and one colored bar per pump,
with the pumps in the legend. To see a month, open the date range (clock icon) and choose its first and last day.

Put the same graph in the template view of a Repeater whose items have a `site` field: each item draws the
volumes of its own site. Placed on an ordinary view, `@site` is `NULL` and the graph draws every site.

## Dynamic map

With the **dynamic map locations** feature, a map shows one marker per Repeater data item, with the live tag
value, actions and card/URL placeholders. This reuses the same Repeater data sets.

When a location opens a **card** view, the location dialog also shows a **variables mapping** editor: it binds the
variables of the card view to other tags, so one template card serves every location with its own tags. On a
dynamic location the mapping applies to every marker's card, together with the item fields as `@field` placeholders.

Several cards can be open at the same time, one per marker; a click on a card brings it to the front, and clicking
the marker of an open card brings that card to the front instead of opening a second one. Cards of a view with a
variables mapping each get their own element ids, so they can stay open side by side. Without a mapping, two cards
of the same view would share the project ids: opening the second card closes the first.

## Permissions

The Repeater uses the standard bSCADA permission dialog like other controls: it controls whether the Repeater and
its items are shown and whether they are enabled.

A **DB data line**, and a **URL line loaded on the server**, can also carry its own permission (line
dialog → **Access**): the server then answers the rows only to users in the enabled groups/roles (403
otherwise), for every consumer of the line — Repeater controls and the layout navigation alike. Lines
without an access setting stay readable by every signed-in user, as before. A URL line not loaded on
the server is fetched by the browser directly from its URL, so whoever can open the URL reads all its
rows: turn on **Load on the server** to scope it. Note the line permission gates the *data*;
whether a Repeater control or a menu item is *shown* remains governed by their own permissions.
The rows of the DB line that feeds the layout menu are also filtered per row on the server (see
[Feed the layout side menu](#5-feed-the-layout-side-menu-from-a-data-set)).

## Notes

- The Repeater loads the data when the view is opened; the server runs the SQL of a DB line from the **saved**
  project, so save the project after changing a query.
- A Repeater nested inside its own repeated view is not repeated.
- A wrong query that was saved produces an empty Repeater; use **Test** in the line dialog to see the SQL error
  before saving.
- The parameters (`@from`, `@to`, `@<field>`) are replaced only for charts and graphs: a Repeater control or
  the side menu runs the SQL of its line as written (on PostgreSQL `@from` is then an error, on SQLite `NULL`).
  Keep separate lines for the Repeater and for the charts.
