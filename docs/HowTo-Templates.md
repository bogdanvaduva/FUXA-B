# Templates in bSCADA

“Template” in bSCADA is not one feature. There is no single *Save as template* library for
controls. Instead, several mechanisms let you design something once and reuse it: a view that
shows many similar devices, a control that repeats a view per data item, a connection that is
copied to many machines, an alarm definition applied to many tags, a recipe type, script
snippets, and the whole-project file. This page describes each of them, how to set it up, and
where its limits are.

| You want to… | Use | Section |
|---|---|---|
| Show the detail page of many same-type devices through one page | One template view + Target Device / variables mapping / internal adapter / `?tagName=` | [2](#2-one-view-for-many-devices) |
| Repeat a designed card/row once per item of a list, table or URL | Repeater control with a content (template) view | [3](#3-repeater-template-view) |
| Place one designed view as an element with parameters (tags of several devices, fixed values, item fields) | Panel control with a content view and parameters | [3.1](#31-panel-with-parameters) |
| Create the same connection on many machines | Export connections (JSON/CSV), then *Import Connections with template* | [4](#4-device-connection-templates) |
| Give many tags the same alarms | *Create alarms* on a device, or export/import alarm definitions | [5](#5-alarm-templates) |
| Reuse a set of tag values with per-product values | Recipe **type** (template) + instances | [6](#6-recipe-templates-types) |
| Start a script from a ready-made code block | Snippets in the script editor **Templates** tab | [7](#7-script-templates-snippets) |
| Clone or back up a whole project | *Save Project As…* / *Open project* (JSON) | [8](#8-the-whole-project-as-a-template) |

## 1. Ground rules for all templates

* A template is **designed once against names or placeholders**, and bound to concrete devices
  or tags only when it is used. Everything that refers to a tag by its internal id (`t_…`) keeps
  pointing at that one tag; everything that refers to a tag **by name** can be re-pointed.
* Creating or importing a template changes the project, so the normal editor permissions apply.
  Recipe templates are stricter: see [6](#6-recipe-templates-types).
* Save the project after setting a template up. Several mechanisms (Repeater DB lines, template
  views) read the **saved** project at runtime.

## 2. One view for many devices

Use this when you have many devices of the same type — pumps, valves, drives, tanks — and want
one detail page for all of them instead of one page per device.

**Prerequisite:** the devices expose the **same tag names**. Create the connections first
(see [Devices and Tags](HowTo-Devices-and-Tags.md)) with identical tag names on each device,
*e.g.* every drive has `Temperature`, `Speed`, `Current`.

Then design the detail view once. Inside it, controls are **not** bound to a concrete device's
tags. There are four ways to make them concrete when the page is opened; pick one (they can be
mixed per control).

### 2.1 Target Device with `@TagName` placeholders

1. In the detail view, bind a control and type `@` followed by the tag name in the tag field,
   for example `@Temperature`. (There is also a **Placeholder** entry in the tag picker.)
   The text after `@` is matched, exactly and case-sensitively, against the tag **names** of
   the target device. A plain `@Temperature` has no brackets — `@[Temperature]` looks up a tag
   literally named `[Temperature]` and finds nothing.
2. On every button that opens the detail page (typically one per device on a list page), open
   the control's **Events**, add the open-view action, and set:
   * **Destination** — the shared detail view;
   * **Target Device** — this button's own device (each button gets its device).
3. At runtime the placeholders are resolved against that device's tags: `@Temperature` shows
   the `Temperature` of the selected drive. Charts and their lines work the same way.

If a placeholder name does not exist on the target device, the control simply gets no value.

### 2.2 Variables mapping (explicit, per opening)

In the same destination event there is a **variables mapping** table. Each row maps a variable
used in the template view (*from*) to a tag of any device (*to*). Use it when the tag names
differ between devices, or when only some controls should follow the selection: design the
template view bound to, say, an internal device's tags (see 2.4) or to `@Name` placeholders,
then map each of those tags to the concrete tag on every opening button.

The mapping also exists on the **Panel** control: a panel that embeds another view can map that
view's variables to other tags in its own properties.

Resolution order when a view loads: a `tagName` URL value (2.3) first, then the explicit
variables mapping, then the Target Device placeholder.

### 2.3 The `tagName` URL parameter (one tag drives the view)

For a view that displays **one** measured point (a gauge, a trend), bind the control's tag
field to the literal text `tagName` (type it in the tag field; it is accepted as-is). Then open
the view with the tag id in the URL:

```text
/index.htm?tagName=t_a95d5816-9f1e4a67        (the id is the tag's internal id, t_…)
```

The control then shows the tag given by the URL. Several controls can bind `tagName` and all
follow the same URL value. Without the parameter the control has no tag and stays empty — this
method is for links/bookmarks/dashboards that pass the parameter, not for buttons inside a view
(use 2.1/2.2 there).

### 2.4 Internal device as an adapter (proxy)

1. Create a connection of type **Internal** and give it the tag names your template view needs
   (`Temperature`, `Speed`, …). Bind the template view's controls to these internal tags.
2. From a **client script**, call `$setAdapterToDevice(adapterName, deviceName)` — adapter is
   the internal connection's name, device is the concrete device's name. Tags are matched by
   name; reads and writes of the internal tags are redirected to the matched tags of the device.
3. Switch the target whenever needed (button, view `onLoad` script, …). The adapter is a
   per-browser mapping: each open browser session points it at its own device.

Use this when one template view must stay alive in the page while the operator switches
between devices, instead of opening a new page per device.

### Which of the four?

| | Target Device `@Name` | Variables mapping | `?tagName=` | Internal adapter |
|---|---|---|---|---|
| Selection happens | in the opening event | in the opening event | in the URL | in a client script, anytime |
| Tag names must match? | yes, exactly | no — mapped one by one | n/a (tag id in URL) | yes, matched by name |
| Many tags at once | yes | yes | one tag (reused by many controls) | yes |
| Page reopened per device | yes | yes | yes | no — same page, new target |

## 3. Repeater template view

The **Repeater** control renders its **content view** once per item of a data source (URL
JSON/CSV, a DAQ/Project-DB SQL query). The content view is the template: design the card, row
or marker once, and the Repeater creates one copy per item. Data sources, layout and
permissions are described in [Repeater](HowTo-Repeater.md); this section is the contract
between the data and the template view.

* **Item fields become `@field` placeholders.** A text or a property bound to `@name` shows the
  `name` field of the current item; with nested data use dotted paths, e.g. `@tags.Temperature`.
  A scalar item (a plain value, not an object) is available as `@value`.
* **Live tag values:** if the field's value is a *tag entry* — an object with `id`, `name`,
  `value` and `timestamp`, as produced by the FUXA Project DB (`devices.tagList`,
  `tags.tagValue`, …) — a control bound to `@tags.Temperature` (or `@tags.Temperature.value`)
  binds that live tag, so every copy shows its own tag's current value.
* **Clicks pass the item on:** click events configured on controls *inside* the template view
  open their destination view/dialog with the current item's fields as placeholder values
  (`@name` → the item's `name`), so a detail page opened from a card can use the same
  placeholder mechanics as in [2](#2-one-view-for-many-devices). The destination itself can also
  come from the item: a destination of exactly `@field` (e.g. `@view`) opens the view named by
  that field — the basis of a DB-driven menu (see [Repeater](HowTo-Repeater.md#4-clicks-open-the-view-named-by-the-item-a-menu)).
  In the opened view (and in the view of a map point's popup, which gets the point's fields the same
  way) a button text `@device` shows the item's `device`, and the `@` lines of a **Chart** or
  bar **Graph** take the item's tags (`@PR` or `@tags.PR`): a button "Chart" under each pump's
  gauge opens one chart view that shows the pressure of the pump that was clicked.
* **Texts in the project languages:** a chart's name or line label written as `@TextID` (a project
  text) is shown in the current language, like the other texts.
* The content view is a normal view: opened on its own it has no item, so its placeholders
  resolve to nothing. Preview it inside the Repeater (the editor shows the items of the saved
  data). A Repeater nested inside its own template view is not repeated.

### 3.1 Panel with parameters

The **Panel** control (Controls group of the editor) embeds another view, and that view can be a template: its content is designed with **names only** (`@p1`, `@label`, `@PR` ...), never with a tag, and each Panel instance fills them.

1. Design the content view: a gauge's tag `@p1`, a text `@label`, a chart line `@PR` ...
2. Draw a **Panel** in the host view and open its properties: choose the **View name**, keep **Inherit the values of the view that holds the template** on, then in **Parameters of the content view** add one parameter per name (the view's placeholders are listed to add them all at once) and fill it with:
   - **Tag** - a tag of any device (one parameter can read device A, another device B),
   - **Value** - a fixed text or number,
   - **Item field** - a field of the view or Repeater item that holds the Panel (`@name`).
3. At runtime the gauges of the content view bound to `@p1` are bound to that tag, live and writable with their own settings, and a text `@label` shows the value.

What the content view receives:

| Parameter | Value in the content view |
|---|---|
| `@p1` -> Tag | the tag entry `{ id, name, value, timestamp }`; a gauge bound to `@p1` (or `@p1.value`) is bound to it live |
| `@label` -> Value | the text |
| `@title` -> Item field `@name` | the item's `name` |
| every other `@name` | the values of the view that holds the Panel (a Repeater item's fields, a view opened from one), when inheriting |

A parameter wins over an inherited value of the same name. A text bound to a tag parameter shows the tag entry; bind `@p1.value` to show the value. A Panel without a view draws nothing but a hint in the editor.

**Declaring the interface.** In the properties of the view used as the template, **Parameters** lists the names it expects, each with a default value and a **Required** flag. A Panel that shows such a view lists them (`*` for a required one), adds a parameter with the default for each name not filled yet, and shows a warning while a required one is empty. The declaration helps the designer; it is not a runtime check: a missing parameter simply resolves to nothing.

**The template library.** A view that declares parameters is a template, so the library needs no separate storage: the **Insert a template** button of the Controls group lists them (name and parameters, `*` for required; a search field and a preview of the selected view). Pick one and draw the Panel that follows: it already has the view and a parameter row per declared name (with its default), and its properties open at once; fill the targets (tag, value or item field).

The **Variable mapping** section below the parameters is the older way to bind a content view's `@name` to tags: it still works (the tag rows bind, and they are read as parameters), and **Convert to parameters** moves its rows into the parameter table.

The Panel scales its content with **Scale mode** (None, Contain, Stretch) and can be the target of a navigation ("set view in panel"). A Repeater is still the control to repeat one design per data item; the Panel with parameters is for a designed view placed as an element with its own values (also inside a Repeater item, where it composes).

The content view can hold **any control**, a Repeater and another Panel: a nested Panel gets the values of the outer one as its parent's placeholders.

#### A tank card, step by step

1. New view **Tank card** (320 x 200): a text control whose text is `@title`, an **Output** control whose tag is `@level`, a text `@unit`.
2. Open its properties → **Parameters**: add `@title` (default `Tank`), `@level` (**Required**), `@unit` (default `%`).
3. In the plant view: **Insert a template** → *Tank card* → draw the Panel. Its dialog opens with the view and the three parameters (the default values filled).
4. Fill them: `@level` → **Tag** of tank 1's device, `@title` → **Value** `Tank 1`, `@unit` → **Value** `%`.
5. Draw a second Panel from the same template for tank 2, with the tag of its own device (another device is fine).
6. Run the view: each card shows the live level of its tank, writable if the Output is an Input.

Inside a Repeater item, leave the parameters you want per item unbound (or bind them to **Item field**) and the item's fields are inherited.

#### Panel with parameters or Repeater?

Both repeat a designed view, but at different levels: the Repeater repeats a design **per data item**, the Panel instantiates a design **once per element** with explicit values.

| | Panel with parameters | Repeater |
|---|---|---|
| Copies | one per Panel you place | one per item of the data line |
| Values from | the instance: parameters (tag of any device, value, item field) and the values inherited from the hosting view | each item: the fields of a URL JSON/CSV row or of a SQL row |
| Placeholder in the design | `@name`, filled by the parameter of that name | `@field`, filled by the item |
| Live tags | a tag parameter binds the control live | a tag entry of the item binds live |
| Layout of the copies | the Panel's rectangle (**Scale mode** contain / stretch) | the Repeater's flex layout (direction, wrap, gap) |
| Choose it when | you have a designed sub-view with an interface (a faceplate) and a few instances, each with its own devices or tags | you have a query or a list and want one card per row, many items, one design |
| Composes with the other | a Panel inside a Repeater item inherits the item fields | a Repeater can sit in a template view (do not repeat the view it is in) |

## 4. Device (connection) templates

Export a finished connection and re-import it as a template to create independent copies —
one per machine — without re-typing tags.

### 4.1 Make the template

1. Configure one connection completely: type, address and connection properties, all tags,
   formats, scale scripts, DAQ settings.
2. On the **Connections** page, open the ⋮ menu → **Export → JSON** or **Export → CSV**
   (`<project>-devices.json` / `.csv`). JSON keeps every property verbatim; CSV is the format
   to edit by hand (4.3).

### 4.2 Use the template

On the Connections page ⋮ menu there are two different imports:

* **Import** — a normal import: device and tag ids are kept. Use it to move or restore a
  connection. A device whose *name* already belongs to a different id is refused.
* **Import Connections with template** — the template import: for every device in the file a
  **new device id** and **new tag ids** are generated and the device is renamed to
  `<original name>_<random suffix>` (rename it afterwards). The bSCADA server device is skipped.

Importing the same file several times therefore creates several independent connections.
Edit each copy's address (and name) after the import; the copies share nothing.

!!! warning "What does not follow the copy"
    Because tag ids are new, views, alarms, recipes, charts and scripts that were bound to the
    original connection still point at the **original** tags. The new copy is a fresh connection:
    bind it in the views and create its alarms (section 5) as needed. If the bindings must
    follow, use the normal **Import** instead (ids kept) — but then ids and names must not
    collide with what is already in the project. In a JSON template, tag scale-script fields
    also copy the source project's script ids verbatim; in a CSV template they contain script
    **names** and are resolved in the target project (4.3), so a script with that name must
    exist there.

### 4.3 The CSV template format

An exported CSV is a self-describing, editable template. Keep its structure and edit values:

```text
#<column>: <description>                     ← comment lines (#) describe every column
@header,id,name,enabled,type,polling,property.address,...   ← devices section header
D@,<device values as exported>               ← one D@ line per device
                                             ← blank line
@header,deviceId,id,name,label,type,address,...daq.enabled,...   ← tags section header
T@,<deviceId>,<tag values as exported>       ← one T@ line per tag
```

* Columns are read **by the header names**, so the exported column set defines what is stored:
  `property.<name>` columns are the connection properties, `daq.<name>` columns the per-tag DAQ
  settings, `options` the tag options.
* This is bSCADA's own CSV dialect, not RFC 4180: fields are comma-separated with **no quoting**.
  A comma inside a value must be written as `~` (the export does this for you).
* `scaleReadFunction` / `scaleWriteFunction` columns contain the scale script's **name** and
  are resolved against the scripts of the project you import into.
* Typical workflow: export CSV → duplicate the `D@` block and its `T@` lines once per machine,
  changing only `property.address`/`property.port` (and device name) → *Import Connections
  with template*. You get one finished connection per block.

## 5. Alarm templates

An alarm definition is bound to exactly one tag. Two features apply one definition to many tags.

### 5.1 Create alarms for all tags of a device

1. On the **Connections** page, select a device and switch to its tags view.
2. Open the ⋮ menu → **Create alarms** (only available in the tags view).
3. In the dialog, define the alarm once — HighHigh/High/Low/Info levels, ranges, delays,
   acknowledge mode, actions — and enable what you need.
4. Confirm: one alarm per tag of the device is created from that definition, named
   `<tag id> [<tag name>]`, each bound to its tag. Afterwards they are ordinary alarms:
   adjust them individually under **Automate → Alarms**.

### 5.2 Export / import alarm definitions

The alarms list can **export** all alarm definitions to `<project>-alarms.json` and **import**
such a file back. On import, name conflicts are asked about: **Replace** overwrites the
existing alarm of the same name, **Copy** imports it under a `-copy` name (`-copy`, `-copy-2`, …).

Imported definitions keep the tag id stored in `property.variableId`. They therefore work
as-is in the same project (or another server running the same project). To reuse them for other
tags, edit the JSON before importing and point `variableId` at the new tags — or use 5.1 in the
target device instead. See also [Setup Alarms](HowTo-setup-Alarms.md).

## 6. Recipe templates (types)

A recipe **type** is the template for a set of tag values; recipe **instances** are concrete
parameter sets (one per product/batch) derived from it. Full widget operation is in
[Recipes](HowTo-Recipes.md); the template part is:

1. Open **Setup → Recipes** and add a recipe type: name, optional description, and at least one
   entry. **Add entry** opens the tag browser — pick the tags that participate and set their
   default values in the type.
2. Bind a Recipe widget in a view to the type. Operators create instances from the type,
   override the values per instance, and **Download**/**Upload** them to/from the devices.
3. Instances store only their own values: when they are read, missing entries are filled from
   the type. Changing an entry of the type therefore changes what every instance shows for
   tags it has not overridden itself.
4. Types can be exported/imported as JSON or CSV from the Recipes page, like connections.

With security on, creating, editing, deleting and importing recipe **templates** requires
administrator permission; instances are operational data with their own (weaker) rules. Types
are stored in the project; instances are not (they live in the server's recipe store).

## 7. Script templates (snippets)

The script editor has three tabs next to the code: **Systems** (system functions, inserted as
calls, with a tag picker where needed), **Templates** and **Test**. A Templates button inserts
a ready-made code block at the cursor (`TemplatesCode`), filtered by the script's mode
(CLIENT/SERVER):

| Snippet | Mode | What it does |
|---|---|---|
| `chart-data` | both | Fills chart lines (`paramLines`) with demo `x`/`y` data and returns them |
| `chart-data-touch` | both | As above, plus the touch point (`xVal`/`yVal`) as a data point |
| `invoke-chart-update-options` | CLIENT only | Gets a chart's options via `$invokeObject`, changes the Y scale, updates it |
| `getHistoricalTags` | both | Reads one hour of history for a tag id with `$getHistoricalTags` and logs it |

Snippets are starting points, not parameters: replace the chart name (`chart_1`) and the
example tag id (`t_…`) with your own before running. There is no way to save your own snippets
as templates in the editor — keep reusable code as a normal script and call it, or copy the
code into the scripts that need it. See [Configure Script](HowTo-configure-Script.md).

## 8. The whole project as a template

**Save Project As…** exports the entire project (views, devices, scripts, alarms, recipe
types, texts, layout) to one JSON file, and *Open project* loads it back (see
[Working in the editor › Projects](Editor.md#projects)). Unlike a device template, all ids are
preserved: it clones the project exactly, which is what you want for a backup or for branching
a "line 1" project into a "line 2" project on another server. It replaces the current project
on load, so export first, and mind the storage it lands in (see
[Project storage migration](storage-migration.md)).

## 9. Not available: "resources templates"

Older/other FUXA documentation mentions saving controls or views as templates in a resources
library (`GET/POST/DELETE /api/resources/templates`, and labels such as *Save as template*).
**In this build that feature is not usable**: the REST endpoints exist, but there is no editor
UI for them and the server manager they call is not present, so calling them fails. Do not
build workflows on them — use the mechanisms in sections 2–8 instead. (Likewise, unrelated
uses of the word — the IoTHTTP tag *write template* `{value}` payload, or widgets on disk under
`_widgets` — are payload/file formats, not editor templates.)
