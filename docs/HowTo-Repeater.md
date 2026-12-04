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

- **URL** — an absolute `http(s)` address, or a path relative to the FUXA server (for example a path served by a
  configured reverse proxy). GitHub *blob* page addresses are automatically converted to the raw file.
- **Data type** — `JSON` or `CSV`.
  - CSV is parsed with the first row as the header; the delimiter (comma, semicolon or tab) is detected.
- **Properties** — comma-separated list of item fields to pass to the template. When empty, every field of the
  item is available (e.g. all columns of a DB row).
- **Path** (JSON only) — dotted path to the items inside the JSON document, for example `data` or `result.items`.
  When empty the whole JSON document is used.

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

The FUXA Project DB also exposes `devices.tagList` (its entries are live tags in the Repeater) and
`tags.tagValue`, `tags.timestamp` and `tags.tag`.

## Dynamic map

With the **dynamic map locations** feature, a map shows one marker per Repeater data item, with the live tag
value, actions and card/URL placeholders. This reuses the same Repeater data sets.

## Permissions

The Repeater uses the standard FUXA permission dialog like other controls: it controls whether the Repeater and
its items are shown and whether they are enabled.

## Notes

- The Repeater loads the data when the view is opened; the server runs the SQL of a DB line from the **saved**
  project, so save the project after changing a query.
- A Repeater nested inside its own repeated view is not repeated.
- A wrong query that was saved produces an empty Repeater; use **Test** in the line dialog to see the SQL error
  before saving.
