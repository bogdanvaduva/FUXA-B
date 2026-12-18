# Changelog

## Unreleased

**More screenshots in the documentation.** New screenshots of a neutral demo plant show the sign-in, the connections and their tags, a runtime view, an alarm and the active alarms, the users ([First project](docs/Getting-Started.md)), the Setup rail ([Working in the editor](docs/Editor.md)), the Settings tabs Server, Single sign-on, Availability and Scaling ([Settings](docs/Settings.md), [Single sign-on](docs/oidc-security.md), [High availability](docs/HowTo-High-Availability.md), [Several projects running](docs/HowTo-Project-Runtimes.md), [Scaling out](docs/HowTo-Scaling.md)), the Plugins page, the alarm list ([Alarms](docs/HowTo-setup-Alarms.md)), the recipes ([Recipes](docs/HowTo-Recipes.md)) and the icon that shows who else is editing a view ([Editing together](docs/HowTo-Editing-Together.md)).

**A Panel with parameters: a view as an element with values.** The Panel control now fills the parameters of the view it embeds (spec 030). The content view is designed with **names only** (`@p1`, `@label`), never with a tag, and each instance fills them: a parameter can be a **tag of any device** (one can read device A, another device B), a **fixed value**, or a **field of the view or Repeater item** that holds the Panel. The other values of the hosting view are inherited unless a parameter binds the same name. A gauge of the content view bound to `@p1` is bound to that tag (live values, writes), a text `@label` shows the value: design a "Tank card" once, drop one per tank. A view can declare its parameters (name, default value, required) in its properties: the Panel lists them, fills the defaults and warns about a missing required one, and the **Insert a template** button of the Controls group lists the views that declare parameters (with a search and a preview) and inserts a Panel with one already configured, its dialog opened to fill the values. The older **Variable mapping** rows still work and can be converted to parameters. See [Templates](docs/HowTo-Templates.md#31-panel-with-parameters).

**Repeater data in PDF reports.** A report's chart item now draws a Line charts definition fed by Repeater
data: the PDF has the rows of the line for the report's period (previous day, week or month; the last 24 hours
for *none*), with the definition as it is when the report runs. The report editor's preview shows the same
chart and its notes, and under the chart the PDF says when the data was cut, rows were left out, the load
failed or timed out, the period has no rows, the definition or line is missing, or a placeholder line has no
tag. A report can show charts but no bar graph, and reports run only for the open project. See
[Repeater data in a PDF report](docs/HowTo-Chart-Control.md#repeater-data-in-a-pdf-report).

**The report chart plugin works on Node 22.** **Chart image for Report** is now chart.js 4 with
chartjs-node-canvas 5, installed together: it draws on the supported Node 22 on Windows and Linux without build
tools, also with an npm that asks to approve install scripts. A server with the old plugin shows **Update** on
the Plugins page; until then a report chart prints a note asking for the update. Tag charts in reports keep
their lines, labels and colors, drawn by chart.js 4. A Repeater data chart in a report is drawn in time order
also when the line's SQL or URL returns its rows in another order, and the report editor asks again for a chart
preview that failed to load instead of keeping it blank.

**Two quick edits of a view no longer look like another user's change.** Changing a view twice within one save
round trip (for example **Chart to show** and then **Date range** in a chart's Property panel within half a second)
showed "Project save failed" and "'Main' was changed by another user": both saves were sent with the revision the
editor had before the first one answered, so the server refused the second. The editor now sends the saves of one
item one after the other, each with the revision of the answer before; saves of different items still go out at once,
and a real change by another user is still refused (see [Editing together](docs/HowTo-Editing-Together.md#your-change-was-not-saved)).

**Charts and bar graphs from Repeater data (reports).** A Line chart and a bar or pie Graph can now draw the
rows of a Repeater data line instead of tag history: in **Line charts** / **Bar & Pie charts** choose
**Use Repeater data…** (see [Data sources](docs/HowTo-Chart-Control.md#data-sources) and the sample report on a tag's history, with the steps in the app and the SQL for PostgreSQL and SQLite; in the definition's menu, below **Add Line (tag)** / **Add Placeholder (tag)**; it removes the definition's tags, **Use tag lines** goes back; in the control's settings such a chart is always **Show mode: History** and a bar graph's **Date range** is the period it opens with), the line, the axis column, an optional series column and the value columns
(**Load columns** lists them and the parameters of the query). The SQL or URL of the line can use `@from`, `@to`,
`@from_ms`, `@to_ms` (the period of the chart's toolbar) and the fields of the Repeater item (`@site`), sent as
bound parameters, never as text: one graph in a Repeater template draws, for example, the volume per pump per day of
each site. The period menu, the date range, refresh and an optional timer reload the rows; a note tells when rows
were left out, the data was cut or the query failed, and a chart exports the drawn data as CSV. The rows come from
the saved project's line through `POST /api/daq/repeater/rows`, with the line's access groups. Two server settings
limit a load: **Rows per load** (`reportMaxRows`, 10 000) and **Time per load** (`reportTimeoutSec`, 15 s).
Existing charts and graphs are unchanged. See [Charts and graphs from Repeater data](docs/HowTo-Repeater.md#6-charts-and-graphs-from-repeater-data-reports).

**A view opened from a Repeater item or a map point follows that item.** A chart in the view opened by a button
of a Repeater item (or of a map point's popup) drew its placeholder lines (`@PR`) without values; they now take the
clicked item's tags, so one chart view shows the pressure of the pump that was clicked. A button text `@device` in
a map point's popup now shows the point's `device` instead of `@device`. A chart's name and line labels written
as `@TextID` show the project text in the current language.

**Modbus TCP reconnects to a slow device.** The connection to a Modbus TCP device had the 2 s read timeout as its
connect timeout, and a connection that timed out was left opening: when it completed a moment later, every retry
was refused as "already open" and logged as `connect error! undefined`, so the device stayed red without reading.
The connection now waits up to 10 s (or the device's Timeout, if longer), a failed attempt is stopped, a connection
that opened anyway is used, and every refused attempt is logged with its reason.

**A chart in a Repeater item draws that item's tags.** A Chart (or bar Graph) placed in the template view of a
Repeater had its placeholder lines (`@PR`, `@tags.PR`) left unresolved, so it stayed empty. Each item now
replaces them with its own tags, like a gauge bound to `@tags.PR`: one pressure chart per pump, for example. A
line `@PR` is the tag named PR in the item's tag field (the `tags` column of a DB line).

**Layout settings fit the window.** The dialog had a minimum size of 950 × 700 px and, on a window less than 920 px
tall, a fixed height of 700 px, so on a laptop or a small window its title, tabs or OK / Cancel went off screen. It
now takes the window's size, as the Settings dialog does: the fields shrink and wrap, a long tab scrolls inside the
dialog, the header preview scrolls sideways, and on a phone the fields go under each other.

**A gauge keeps its zone color after a resize.** With *Needle and value in zone color*, resizing the window (or a
control sized in percent) redrew the needle in the pointer color while the value kept the zone color. Both now keep
the zone color.

**No more flicker on a view with controls sized in percent.** When such a view was a few pixels larger than the
window (a control 100 % wide that does not start at the left edge), the page's scrollbars appeared and disappeared
every frame and the whole page flickered. The layout now notices when it keeps returning to the same sizes and
stays at the smallest of them; it follows the window again as soon as the window changes size.

**The header date and time fit on a phone.** When the header's date and time did not fit on one line (a narrow
screen), the date was pushed above the header and the time below it. They now wrap onto two lines centred inside
the header, in the views and in the layout preview of the editor.

**Controls sized in percent of the screen.** A Repeater, Table, Chart, Graph, Iframe, Image, Video, Scheduler,
Recipe or Panel can have its width, height, left and top in percent of the space where the view is shown (the
window without the header and the side menu, or the panel, card or dialog), with a minimum and a maximum in px. At
runtime the control follows the window, the phone's orientation and the side menu at once, and its content reflows
(repeater items wrap, charts redraw) without a reload. A view with such a control is as wide as the window, so a
main screen designed at 1024 px no longer scrolls sideways on a phone. Set it in the editor in the **Size** panel,
under **Transform**; resizing or moving the control with the mouse updates the percentage, and the control gets a dashed outline.
The runtime page no longer has a minimum width of 640 px. Older versions show these controls at their drawn size and
keep the settings. See [Views and controls](docs/HowTo-Views.md#7-fit-phones-and-tablets-sizes-in-percent)
(`docs/specs/027-percentage-sizing`).

**A project storage switch reloads the project in the browsers.** After *Switch and copy project* or *Use project
in storage* (Settings → Project storage), the editor and every other connected browser kept showing the project of
the old storage until F5, because the project usually keeps its id. The browser that switched now reloads the project,
and the server tells the others (`project-changed` with `storage: true`), which reload at once, the editor too.

**Project languages work everywhere.** The project texts (`@TextID`) were not translated in views opened after the
project had loaded (the lab, for example). A user's own language was never applied, a language chosen in the header
stayed in use after it was renamed or removed, and texts edited in the editor needed a reload. Now the texts are
translated wherever a view opens and follow the editor's changes. The language is the one chosen in the header (if
it still exists), else the user's language, else the project default. Loading a view no longer stores a choice. See
[Views and controls](docs/HowTo-Views.md#6-texts-in-several-languages).

**Romanian interface.** The editor and the views can be shown in Romanian (`ro.json`): choose *Română* in
Settings → System → Language, in a user's language or in a notification's language.

**The documentation follows the steps of building a SCADA.** The site is grouped as Architecture (what each
component does, architecture and roadmap, code architecture), Getting Started (install, first project, using the SCADA
features, setup scenarios) and HowTo in the order of the work (the editor, connect devices, design the views, automate,
settings and security, several servers and sites); the home page starts with that reading order.
[What each component does](docs/Components.md) is rewritten for those who plan an installation: for each part its job,
when you need it and when not, what it needs and what happens when it fails, with one example plant throughout and
guides to choose between parts that overlap (direct, gateway or FuxaRemote; script or Node-RED; high availability or
scaled mode; which history database). [First project](docs/Getting-Started.md) is a complete tutorial from sign-in to
an operator account. New pages [Views and controls](docs/HowTo-Views.md) (from the View, Bind Controls, Bind Shapes and
Animate Pipe pages) and [Working in the editor](docs/Editor.md) (Setup rail, projects, moving dialogs, keyboard
shortcuts; from Save/Load Project and Tips and Tricks). [Alarms and notifications](docs/HowTo-setup-Alarms.md) and
[Scripts](docs/HowTo-configure-Script.md) now describe every setting (levels, delays, acknowledgement modes, actions,
notification receivers, delay and repeat; execute modes, scheduling, system functions, authorization). The empty Live
Demo page is gone. The old addresses redirect to the new pages.

**Two new documentation pages: the components and setup scenarios.** [What each component does](docs/Components.md)
explains each part of bSCADA in prose (server and its data folders, editor, views, project store, settings,
connections and drivers, live values, history, alarms, scripts, scheduler, recipes and reports, users and security,
plugins, Node-RED, gateways, FuxaRemote, several projects, high availability, scaled mode, install packages) and which
part runs where. [Setup scenarios](docs/Setup-Scenarios.md) gives complete step-by-step setups with a check for each:
a trial, a plant server as a Linux service or with Docker, HTTPS behind a reverse proxy, a panel PC, the project and
history in PostgreSQL, remote sites through gateways, a local HMI per site with a central overview, several projects
on one server, a team of engineers, high availability, the scaled mode, company single sign-on, a site without
internet access, connecting other systems, and backups and updates. The Settings page no longer says that alarms,
scripts and schedulers run only for the open project.

**Building the Docker image locally is documented.** [Installing and running](docs/Installing-and-Running.md) and
CONTRIBUTING give the command (`docker build -t <name> .` from the root of a checkout) and the build arguments
`INSTALL_ODBC`, `NODE_SNAP` and `NODE_RED_VERSION`, and how to move the image to another machine with
`docker save` / `docker load`. The old instructions downloaded only the `Dockerfile`, which cannot
build: it copies the client and server source from the checkout.

**A Docker image built from a checkout no longer contains the local data.** `.dockerignore` now leaves out the runtime
folders (`_appdata`, `_db`, `_images`, `_logs`, `_pkg`, `_reports`, `_webcam_snapshots`, `_widgets`) at any depth.
Before, a build from a checkout where the server had been run from source copied `server/_appdata` (settings and
secrets), the project and history databases and the logs into the image.

**Renamed to bSCADA** (spec 025, `docs/specs/025-rebrand-bscada`). Everything people read says bSCADA:
the browser title, loading screen, sidenav, About dialog ("Based on FUXA by frangoteam"), help and
tutorial titles, the device type labels "bSCADA server" / "Remote bSCADA server", messages in all 13
languages, server logs (`bSCADA V.…`, `bSCADA started!`), CLI tools, the load test report, the desktop
app (`productName` bSCADA, release files `bSCADA-*`), the headless build, the Node-RED palette and the
docs (site "bSCADA Documentation"; the page `Using-FUXA-B` is now `Using-bSCADA`, the old address
redirects, docs build needs `mkdocs-redirects`). The client and server npm packages are `bscada` /
`bscada-server`. Technical names stay `fuxa` (data files, PostgreSQL tables and channels, `FUXA_*`
variables, cookies, headers, device types, the built-in device `FUXA`, `fuxaScriptAPI`, Node-RED node
types, desktop `appId` and profile folder), so an update needs no action. The repository and docs site
kept their `FUXA-B` addresses until spec 026 (below). See [Names that stay "fuxa"](docs/Code-Architecture.md#names-that-stay-fuxa).

**The repository is `bogdanvaduva/bSCADA`** and the docs site `https://bogdanvaduva.github.io/bSCADA/` (spec 026,
`docs/specs/026-rebrand-repository`). GitHub redirects the old repository address (clones, remotes, links); old docs
links land on the same page and anchor of the new site through the redirect pages below. Every link the project
gives (README, docs, package metadata, the editor's and the desktop app's Help) uses the new addresses; update
your clone with `git remote set-url origin https://github.com/bogdanvaduva/bSCADA.git`.

**Security reports go to bSCADA.** `SECURITY.md` asks for private reports through the repository's GitHub security
advisories instead of the FUXA maintainers' email, and points to the FUXA policy for issues that are also in upstream
FUXA. CONTRIBUTING clones into `bSCADA`.

**The desktop app is identified as bSCADA** (spec 026, `docs/specs/026-rebrand-repository`): application id
`com.bogdanvaduva.bscada`, npm name `bscada`, folders `bSCADA` (profile) and `bscada-app` (recent projects and options).
The first start copies the folders of the FUXA-named desktop app once and leaves them unchanged. Windows installs the
new app next to the old one: see [Installing and Running](docs/Installing-and-Running.md).

**bSCADA Docker image** (spec 026, ADR-002): `ghcr.io/bogdanvaduva/bscada` (linux/amd64, arm64, arm/v7) is published
by `.github/workflows/docker-publish.yml` on every published release (tags `X.Y.Z`, `X.Y`, `latest`) and by hand. The
install docs use it instead of upstream's `frangoteam/fuxa`; the folders inside the image are unchanged, so a compose
file keeps its volumes when only the image name changes. The workflows that published nothing (`docker-ghcr.yml`,
`docker_image.yml`, `docker_rc.yml`, `docker_release.yml`) are removed and `docker-ci.yml` builds on `master`. The
docs no longer offer upstream's npm package as an install of bSCADA.

**Redirects for the old docs address** (spec 026, ADR-001): `tools/docs-redirects` makes, from the built site, a
redirect page for every old page address (`/FUXA-B/<page>/` → `/bSCADA/<page>/`, anchor kept) and a 404 fallback,
published as the user site `bogdanvaduva.github.io`.

**The docs' examples say bSCADA.** The root `compose.yml` runs the bSCADA image `ghcr.io/bogdanvaduva/bscada`
(it still pulled upstream's `frangoteam/fuxa`) with the service `bscada`. In the docs, the names a reader picks
say bscada: the scaling compose example (`x-bscada`, image `bscada`), the Docker install (service, `docker/bscada`
folder, `bscada_*` volumes; an existing compose file keeps its own volume names), systemd units, install folders, the
base path example `/bscada`, HAProxy backends and cookie, the OIDC examples (also in the comments of
`settings.default.js`), the Node-RED build argument `BSCADA_IMAGE`, and the prose that still said "Fuxa" (scripts,
ODBC, WebSockets, widgets). The README shows how to run the bSCADA image instead of saying none is published.
Stored names (PostgreSQL database/user/schema `fuxa` of the examples, tables, `FUXA_*` variables, files) are
unchanged. `client/test/brand.test.cjs` checks the compose image and the install pages.

Merged with upstream FUXA (2026-12-17): **several map cards open at once** — each marker's card stays open beside the
others and a click brings it to the front; a card's placeholder binding is saved (the location dialog got the
devices as a list) and the dialog is wider. In this fork a card is kept per point, so each marker of a dynamic
location has its own card at the marker's position, with its own element ids when the location maps variables.
**Pie charts show their data labels** (the plugin was not registered), centred by default, and the data-label
settings are offered for pie charts too. The line chart and bar/pie chart setup dialogs no longer close on a
click outside them.

Merged with upstream FUXA (2026-12-16): **variables mapping for map location cards** (#2784) — the location dialog
shows a variables mapping editor when a card view is chosen, so one template card view can be bound to each location's
own tags. Combined with this fork's dynamic locations: a dynamic marker's card gets both the location's mapping and
the item fields as `@field` placeholders.

Merged with upstream FUXA (2026-12-13): **read/write permission on tags and devices** — a device and/or
its tags can carry a group bitmask (`permission`, bits 0-7 write / 8-15 read) or role lists
(`permissionRoles`, show = read / enabled = write); the server enforces them on realtime values,
DAQ queries, the command/script/recipe APIs and device enable, and the client notifies the user
about denied tags. Integrated with this fork's live channel and DAQ scoping (the read filter is
computed at subscription and applied inside the project rooms; denied DAQ sids return empty with
the unauthorized header/field as upstream). Note: the tag-permission index is a single one for the
open project — additional project runtimes share it (rebuilds come from the open project's devices).
Since fixed: each project runtime has its own index (spec 012, below).

Merged with upstream FUXA (2026-12-12): **Panel context variables** (a Panel, card or dialog maps the variables of
its view to other tags; the Panel settings open as a dialog), IoTHTTP driver review fixes, the permission icon in the
script list, and the runtime header shadow fix.

### Added
- **Server settings in the editor (spec 023)**: new **Server** tab (HTTP request log level, heartbeat, allowed
  origins, API and sign-in rate limits, history on/off and file split, device stale-read watchdog, webcam snapshot
  clean-up, plugin install options, Node-RED unsafe modules), **Availability** tab (high availability, projects that
  run in addition to the open one, chosen from the store) and **Single sign-on** tab (every OIDC option, the client
  secret kept on the server); the refresh-cookie sign-in and its expiration in **System**. `GET`/`POST
  /api/server-settings` (administrators) save them in `mysettings.json` `serverSettings`, read at the next start over
  `settings.js`, with a check per field and the list of settings waiting for a restart. See
  `docs/specs/023-server-settings-editor` and Settings › From the editor.
- **Every dialog can be moved (spec 024)**: in the editor and at runtime, by its title, its header or close bar, or
  the uncovered edge of its container, never by its content (fields, drawings, a runtime view, video); with the mouse,
  touch or a pen; at least 48 px always stays on screen, also after the window gets smaller. One document-level
  handler (`_services/dialog-drag.service.ts`) replaces the `mat-dialog-draggable` directive, so new dialogs need no
  attribute; the date range picker and the user information popup get a thin drag bar. A regression test fails for a
  dialog without something to hold. See `docs/specs/024-draggable-dialogs` and Using the SCADA features › Moving dialogs.
- **The Settings dialog fits every screen (spec 023)**: from phones to desktops, rows wrap, fields shrink to the room
  left, labels wrap, long tabs scroll inside the dialog with OK / Cancel in view, the tab bar scrolls.
- **Scaling settings in the editor (spec 022)**: **Settings → Scaling** sets the scaled mode, role, node name,
  Redis (address or Sentinel, passwords, TLS, key prefix), the cluster timing and stream lengths, the live-value
  window and the history queue of this server, with **Test Redis** (one PING, the time or the error) and **Save**.
  The values are checked (one message per field), saved in `mysettings.json` and read at start over
  `settings.js`; the live-value window applies at once, the rest at the next restart, and the tab shows what is
  in use, what the environment (`FUXA_ROLE`, `FUXA_NODE`) overrides and which saved settings wait for a restart.
  Routes `GET` / `POST /api/scale/settings`, `POST /api/scale/test-redis` (administrators). See
  `docs/HowTo-Scaling.md` and `docs/specs/022-scaling-settings-editor`.
- **Horizontal scaling (spec 021)**: capacity for large projects (target 100 000 tags in one
  project), see `docs/specs/021-horizontal-scaling`.
  - **Health**: `GET /api/scale/health` (admin) gives the load of the server (values in/out per second,
    value delay, views, history queue and dropped samples, event-loop delay); `GET /api/scale/status`
    lists the servers. Settings version 1.9 adds `liveValues`, `daqQueue` and `scale` (merged from
    the defaults).
  - **Values only to subscribed views, grouped**: a changed value goes only to the views subscribed to
    its tag (an index tag → views instead of filtering every view at every change; a view no longer gets
    empty `device-values` messages), and the changes of `liveValues.windowMs` (default 100 ms) reach a
    view as one message with the latest value of each tag. The drivers emit all the values of a device at each
    change; a tag whose value and time did not change since it was sent to a view is not sent again.
  - **History written in batches**: a bounded queue per DAQ storage (`daqQueue`) writes the samples in
    batches: SQLite in one transaction, PostgreSQL in one `unnest` insert per table, InfluxDB and QuestDB in one
    write (TDengine keeps one write per device call: its sub-tables key the rows by time). Live values never
    wait for the history; a full queue drops the oldest samples (counted in the health), a failed batch is retried.
  - **Alarms checked on change**: at each tick only the alarms whose tag changed, and the ones waiting on a
    delay or an acknowledgement, are checked (before: every alarm every second), with the same results.
  - **Load test**: `npm run loadtest` (`tools/loadtest`) plays simulated gateways and views against a
    server, measures the delay from the gateway to the view, reads the server health and writes
    `report.json` / `report.md` with a pass/fail verdict against the targets. A run fails when the load was
    not applied (less than 90 % of the target changes sent), no delay was measured, a view or gateway
    dropped, or the server did not answer its health within 5 s.
  - **Schedulers in the project store**: the schedulers are kept per project in the table `schedulerstate`
    of the project store (SQLite or PostgreSQL) instead of the local file `scheduler.db`, so every server of
    a PostgreSQL store sees the same schedulers. The first start copies `scheduler.db` once under the
    running project (the file is left untouched). A project delete removes its schedulers; a copy to a new
    project, a storage switch and `npm run migrate-storage` carry them.
  - **Alarms, notifications and scripts in every running project**: a project of `runtimeProjects` checks its own
    alarms (state and history stored under it), sends its notifications and runs its scripts with its own tags; its
    alarm status and script console go only to its views. A manager that fails to start puts the project runtime in
    the `error` state (the others keep running) until the next reload. The scheduler runs per project too.
  - **A scheduler slot runs once**: each start and end of a schedule records its time in the scheduler's `last_run`
    in the project store before it acts; a slot already recorded (by another server on the same PostgreSQL store,
    or a server that took over) is skipped. If the store cannot be reached the slot runs (logged).
  - **Scaled mode start**: `scale.enabled` with `scale.role` / `FUXA_ROLE` (`front`, `worker`, `both`, read only in
    scaled mode) and the node name (`FUXA_NODE`, `scale.node`, the high availability node, then `<hostname>:<port>`).
    A server in scaled mode checks that the project store is PostgreSQL and that Redis answers (`ioredis`, URL or
    Sentinel, password, TLS) before it processes anything; a failed check is logged once and retried every 10 s,
    and processing starts once it passes. `ha.enabled` is ignored in scaled mode. `GET /api/ha/health` answers 200
    on a ready `front`/`both` server, 503 on a worker. Values, commands and workers follow (see
    `docs/HowTo-Scaling.md`).
  - **Bus over Redis Streams** (`runtime/scale/bus.js`): live values with the last value of each
    tag, project events (the last alarms snapshot kept), commands to a node with a deadline (a command past its
    deadline is never run) and their replies, the front server of each gateway. While Redis is down every call
    rejects at once with `bus-unavailable` and the readers resume where they stopped. Tests run on an in-memory
    Redis and, with `FUXA_TEST_REDIS` (`test/compose.redis.yml`), on a real one.
  - **Values and device commands over the bus** (`runtime/scale/values.js`, `bus-devices.js`, `commands.js`):
    a worker publishes the values of its devices; a front loads the last value of every tag, then
    follows the stream (no gap, no value sent twice) and feeds its views; while the bus is down the views show the
    devices disconnected and the values bad, and the values flow again when it is back, without a restart. On a
    front the devices manager is a facade with the same functions: reads from the value cache and the project
    definition, writes, browse, node attributes and the other device calls sent to the server that runs the device
    (answered `no-owner`, `timeout` or `bus-unavailable` when it can't be reached). A device's driver object
    (`$getDevice`) is not available on a front.
  - **Live bridge, alarms and scripts over the bus** (`runtime/scale/live-bridge.js`, `bus-alarms.js`): the device
    status, alarms, script console and script commands (`$setView`, ...) of a project run on a worker reach the views
    of that project on every front server; a front that starts later gets the last alarms at once. On a front the
    alarms manager answers from the worker's last alarms snapshot, filtered per user like the manager does (the
    alarms manager gained `getSnapshot()`); acknowledgements, clear, alarm history, scripts and system functions
    run on the worker, scripts in the user's tag-permission context.
  - **Alarm, script and scheduler requests of a running project**: the views opened with `?project=<name>` send
    their alarm list, acknowledgement and history, script, system function and scheduler requests with
    `?project=<name>`, and the server answers them with that project's managers; the alarm status asked over the
    socket is that of the view's project. Without `?project` they act on the open project, as before. A project that
    does not run on the server answers 409 `project_not_running`, an unknown one 404, one the user may not open 403.
  - **Workers share the devices** (`runtime/scale/control.js`, `shards.js`, `coordinator.js`, `project-lease.js`,
    `nodes.js`): in scaled mode the servers register in the project store (`fuxa_nodes`, a heartbeat every
    `heartbeatMs`). The devices are grouped in shards (one per device, one per gateway with all its devices); one
    worker, the coordinator, assigns them to the alive workers by tag count (within ±20 %, fewest moves, a shard moved
    at most once per `rebalanceMinIntervalSec`, a dead worker's shards reassigned at once). A worker runs a shard only
    while it holds its lease (`fuxa_shard_lease`, epoch per owner) and stops it before the lease can expire when the
    store can't be reached, so a device is never read by two workers. One worker holds the project lease and runs the
    alarms, notifications, scripts and schedulers. `GET /api/scale/status` lists the servers, the shards with owner and
    target, the project lease and the servers whose shared settings differ.
  - **Roles in the runtime**: with scaled mode on, a `front` runs no device and serves the views through the bus, a
    `worker` refuses the views (sockets closed, API 503 except `/api/ha/health`, `/api/scale/*`, `/api/version`) and runs
    its shards, `both` does both. The values reach the views only through the bus, so every front shows the same.
    Gateways connect to the front servers; their values, backfill and status go to the worker that owns their shard,
    and writes and browse go back through the front the gateway is connected to. A device added, changed or removed
    in the editor is started, restarted or stopped by its worker only. Scaled mode runs the open project only
    (`runtimeProjects` is ignored and logged). Tests run two fronts and two workers in one process, in memory and
    on Redis + PostgreSQL.
  - **Docs**: `docs/HowTo-Scaling.md` describes the roles, shards, coordinator, gateways, project changes, the switch
    from high availability and back, and `/api/scale/status`; Architecture, High availability, Gateways, Settings,
    CONTRIBUTING and the known limitations are updated (the scaled mode is not yet measured on a real cluster).
  - **Verification**: `docs/specs/021-horizontal-scaling/verify-report.md`; the load criteria that need a
    multi-machine cluster are deferred as tech debt (ADR-010, accepted; verification gate approved).
- **Plugins installed locally on a gateway (spec 020)**: a gateway no longer depends on the main
  server and the public npm registry for its plugins.
  - **Local list**: `gateway.plugins` / `FUXA_GATEWAY_PLUGINS` (`name@version`), installed at start
    before any device, also without the main server. The local version wins over the main server's.
  - **Offline installation**: `plugins.registry` (npm mirror) and `plugins.offlineDir` (default
    `_pkg/offline`) with bundles: a plugin packed with its whole dependency tree, native parts
    built, stamped with its platform and refused on another one.
  - **Plugins command**: `npm run plugins -- list | install <name>@<version> | install --file <bundle> |
    remove <name> | pack <name> [--out <dir>]`, with FUXA-B stopped (errors kept in
    `_pkg/plugin-errors.json`).
  - **Retries**: missing plugins are installed again at start, on every reconnection and with every
    configuration, even an unchanged one (a failed plugin at most once a minute). Fixed: a gateway
    restarted from its cache never retried a failed plugin. The cache keeps the plugin list. A
    device that had no driver starts once its plugin is installed, without a restart.
  - **Report**: the gateway reports its installed and failed plugins and why a device has no
    driver. These appear in `GET /api/gateways`, in **Settings → Plugins** (panel of the
    connected gateways) and as the tooltip of the device status in the device list.
- **Repeater URL lines loaded on the server (spec 019)**: a URL line has the option **Load on the
  server**. The FUXA server then fetches the URL saved in the project (absolute http/https, 10 s,
  10 MB) instead of the browser, applies the line's **Access** setting (403) and, for the line of
  the layout menu, drops the rows the user may not open, like a DB line. The URL can stay on a
  network only the server reaches. New endpoint `GET /api/daq/url/repeater`.
- **Plugins reach running servers and gateways (spec 019)**: a plugin recorded in a PostgreSQL
  project store by one server is installed by the other servers while they run (notice on the
  project channel; checked again when the listener reconnects), and their runtime restarts when a
  plugin was installed, so its devices start. A gateway gets the plugins of its devices with the
  configuration from the main server, at the recorded version, and installs the missing ones
  before it starts them.
- **Installed plugins recorded in the project store (spec 018)**: the plugins installed or removed
  in Settings → Plugins are recorded in the project storage (store-wide tables `plugins` and
  `storemeta`, on SQLite and PostgreSQL). A server that starts on that storage installs the
  recorded plugins it is missing, at their recorded version, before devices and the web server
  start, so a project file or a PostgreSQL store moved to another server brings its drivers. A
  project storage switch does the same before the runtime restarts; a switch with copy carries
  the plugin list. Existing installations record their plugins on the first start. Settings
  `plugins.autoInstall` (default on) and `plugins.installTimeout` (300 s per plugin, npm is
  stopped at the limit); nothing is uninstalled automatically. The Plugins dialog shows the
  recorded version and failed installations. A plugin that fails to load no longer keeps the
  server from starting.
- **Element visibility decided by a database view (spec 017)**: the **Visibility by function or
  view** binding can name a view or table of rule rows (`project`, `view_id`, `element_id`,
  `username`, `role`, `visible`, optional `groups` bitmask) on SQLite and PostgreSQL alike; FUXA-B
  reads the rows of the opened view and applies the default contract (admin sees, grant needed, deny
  wins). On PostgreSQL a function with the name still wins. The default table may carry `groups`
  too (Settings gives the updated PostgreSQL function). Each bound name is now decided on its own: a
  failing name hides only its own elements, and on SQLite a name that exists nowhere follows the
  static Hide flag (the answer lists it in `notEvaluated`) instead of the whole view being ignored.
- **The server filters the rows of the DB-fed navigation (spec 015)**: the DB data line that feeds
  the layout side menu answers each user only the rows of the menu items that user may open (same
  `permission`/`permissionRoles` columns and aliases as the client; descendants of a dropped row
  are dropped too). Hidden menu rows are no longer readable through `GET /api/daq/sql/repeater`.
  Other lines are unchanged. The known limitation now only covers URL-fed menus.
- **Permissions on DB Repeater lines and gateway scale-script system functions (spec 014)**: a DB
  data line can carry an access permission (line dialog → Access) that the server enforces on
  `GET /api/daq/sql/repeater` (403), protecting the rows of Repeater controls and the DB-fed
  navigation alike; unconfigured lines are unchanged. Scale scripts on gateways can now use the
  device-backed system functions against the gateway's local devices (`$getTag`, `$setTag`,
  `$getTagId`, `$getDevice`, `$enableDevice`, `$getDeviceProperty`, `$setDeviceProperty`).
- **Element visibility by database function now also on SQLite (spec 013)**: with the default
  SQLite project storage, bindings to the default `fuxa_element_visible` contract are evaluated
  from the `fuxa_element_visibility` table (same grant/deny rules and admin override as on
  PostgreSQL; a missing table fails closed). Custom PostgreSQL functions remain PostgreSQL‑only —
  on SQLite their bindings are ignored and the static Hide flag applies, as before.
- **Tag permissions per running project; persistent gateway backfill (spec 012)**: each running
  project now has its own tag/device permission index (built from its own devices), so
  `runtimeProjects` tags are restricted like the open project's; and the gateway backfill buffer
  is persisted to a local file (`gateway.backfillFile`), surviving gateway restarts. The
  corresponding known limitations are removed.
- **Gateway completion (spec 011)**: the phase‑1 gateway limits are gone — values read while a
  gateway is disconnected are buffered (bounded, `gateway.backfillMax`) and backfilled into DAQ
  on reconnection with their original timestamps; tag scale scripts run on the gateway (the main
  server sends the referenced scripts in the config; system functions like `$getTag` are not
  available there); an API key can be bound to one gateway id (`gateway` field on the key, refused
  for other gateways); and OPC UA node attributes are read through the gateway like browse.
  See docs/HowTo-Gateway.md and docs/specs/011-gateway-completion.
- **Layout side menu from a data set**: the navigation side menu itself can be fed by a Repeater
  data set — in Layout → Navigation, **Menu items from data** selects a data set (and line); each
  row then becomes a navigation item with the same options as a static item (text, view by id or
  name, `[link]`/`[alarms]` targets, icon, image, group/role permission, and children via a
  `parent` column), filtered by the signed-in user's permissions. The static list stays as
  fallback when the data cannot be loaded. See docs/HowTo-Repeater.md §5 and
  docs/specs/010-navigation-from-repeater.
- **Repeater items can open the view named by the item**: a navigation destination (open view,
  window, dialog, card or panel) of exactly `@field` in a Repeater template resolves from the
  clicked item's field, so a DB-driven main menu is one Repeater over a menu table — each row's
  button opens the view named by its `view` column. Fixed destinations are unchanged; a missing
  field opens nothing. The event editor accepts an `@field` destination (text input next to the
  view list). See docs/HowTo-Repeater.md and docs/specs/009-repeater-item-navigation.
- **Element visibility by database function**: any element in a view can have its visibility decided by a
  user-defined PostgreSQL function in the project database (editor: **Visibility by function** next to
  Hide). On view load the server calls the function with the signed-in user's identity
  (name/groups/roles), project, view and element id, and the client shows the element only when it
  returns true — for every element type, evaluated per user on the server, fail-closed if the call
  fails. Needs the PostgreSQL project storage; with SQLite the binding is ignored. The function is
  external integrator code; docs/Settings.md includes a tested, table-driven default function.
  See docs/Settings.md and docs/specs/008-element-visibility-function.
- **Alarm state and history in the projects database**: the current alarms and the alarm history are no longer
  kept in a separate local `alarms.fuxap.db` file. They are stored per project in the project storage
  selected by `settings.storage.type` (SQLite `project.fuxap.db` or the PostgreSQL schema, tables
  `alarmstate`/`alarmchronicle`), so a PostgreSQL server archives its history in PostgreSQL, two servers
  on the same store see the same history, and switching the project storage (or the project) carries/shows
  the right rows. An existing `alarms.fuxap.db` is copied once on the first start under the running project
  and left untouched; copying a project to a new name carries the state with an empty history. The
  migration tool copies the alarm tables too, and the reports/scripts **FUXA App DB** node reads them from
  the project storage. See docs/storage-schema.md and docs/specs/007-alarms-in-project-store.
- **Templates documented**: new page `docs/HowTo-Templates.md` describing every template mechanism in the app —
  one view for many devices (Target Device `@TagName` placeholders, variables mapping, `?tagName=` URL, internal
  adapter), the Repeater template view, device/connection templates (export JSON/CSV, import with template, the CSV
  format), alarm templates (create alarms for all tags of a device, export/import definitions), recipe types,
  script snippets and the whole-project file; it also records that the `/api/resources/templates` endpoints are not
  usable in this build. The `@[tag]` syntax in `docs/HowTo-use-same-view.md` is corrected to `@tag`.
- **Security settings stored with the users**: with the project storage in PostgreSQL, the security settings
  (security on or off, editor-only mode, user roles, session durations, refresh cookies, the signing secret) are
  stored in the table `security_settings` of the storage schema. A server that uses the schema applies them over its
  local ones; a schema without them gets the settings of the first server. A change on one server applies to the
  others at once (NOTIFY), and the sessions are valid on every server of the schema. A new secret or security turned
  on signs everyone out. Rate limits, Node-RED, HTTPS and OIDC stay per server. With SQLite nothing changes. See
  docs/Settings.md and docs/specs/006-security-in-project-store.
- With security on, the "no access to the running project" message of a browser that isn't signed in offers to sign in.
- **DAQ storage on the project's connection**: with DAQ type PostgreSQL, the new option **Use the project's
  connection** (`daqstore.useProjectConnection`) records the history in the project storage database and schema,
  with its login. Only the table name is set; the history follows a project storage switch, a project table name is
  refused, and while the project storage is SQLite the history goes to the local SQLite store.
  `GET /api/settings` (admin) returns `daqstoreStatus`. See docs/Settings.md and docs/specs/005-daq-project-connection.
- **Gateways**: FUXA-B started with `FUXA_ROLE=gateway` (or `role: 'gateway'`) runs backend-only and reads the
  devices whose new **Gateway** field (Device properties) names its id, in every project of the main server's store.
  It forwards their values over an outbound WebSocket (`<basePath>/gateway`, API key authentication) and carries
  out writes and OPC UA/BACnet browse sent from the main server. It keeps the last configuration locally and
  keeps reading while the main server is down. On the main server, a gateway device has values `null` and status
  `connect-error` while its gateway is disconnected. `GET /api/gateways` (admin) lists the connected gateways.
  See docs/HowTo-Gateway.md.
- docs/Architecture.md: the target SCADA architecture (main server, project store, gateways) and the roadmap.
- **Live updates per project**: each browser is attached to the room of the running project when its user may
  access that project (same rule as the project API), and live data (values, device status, alarms, scheduler,
  recipe progress, script console, project changed) goes only to that room. The new socket.io message
  `project-access { id, name, granted, reason? }` tells the browser the running project and its access; the views
  show a persistent "no access" message, and reload (editor: ask to reload) when another project starts.
  `project-changed` carries the project. `GET /api/live/connections` (admin) returns the browsers per project.
  See docs/Settings.md "Live updates and project access".
- **Several projects running at once**: the new setting `runtimeProjects` lists projects of the store that run in
  addition to the open one, each with its own devices (gateway devices included), DAQ history scope and live values.
  Views open them with `?project=<name>` (same access rule as the open project; `project-access` reason
  `not-running` otherwise). Saving a device of such a project, or a change of it by another instance on the same
  PostgreSQL store, restarts only that project's devices. `GET /api/runtimes` (admin) lists them. Alarms, scripts,
  scheduler, recipes and reports stay with the open project. See docs/HowTo-Project-Runtimes.md.
- **Editing together**: the editor saves each item (view, device, script, alarm, ...) with the revision it loaded;
  a save based on an outdated revision is refused (`409 conflict`) instead of overwriting another engineer's change,
  and the editor offers to reload. `POST /api/projectData` accepts `rev` and answers `{ key, rev }`;
  `GET /api/project/revisions` lists the revisions. The editor's views list shows who else is editing each view
  (socket.io `editor-presence`). See docs/HowTo-Editing-Together.md.
- **High availability**: the new setting `ha` (`FUXA_HA_ENABLED`, `FUXA_HA_NODE`) runs several servers on one
  PostgreSQL project store. One server is active: it holds a lease in the table `fuxa_ha_lease` and processes the project
  (devices, DAQ, alarms, scripts, scheduler, `runtimeProjects`). The others stay on standby and take over within
  `leaseSeconds` (15 s) when it stops or loses the database. Gateways take several server URLs (array, or separated by
  commas) and connect to the active one; a standby server refuses them with close code `4503`.
  `GET /api/ha/health` (no authentication, 200 active / 503 standby) is for load balancers, and `GET /api/ha/status`
  (admin) gives the lease. On `SIGINT`/`SIGTERM` the server stops processing and releases the lease.
  See docs/HowTo-High-Availability.md.

### Changed
- **Client: the unused Karma and Protractor test setup is gone**: the leftover `e2e/` folder, the one
  `repeater-config.component.spec.ts`, `src/tsconfig.spec.json`, the `test` / `e2e` targets of `angular.json` and the
  `npm run e2e` script were removed (their runners and config files were already missing, so `ng test` / `ng e2e`
  failed). The client tests are the `node --test test/*.test.cjs` suite; the root `tsconfig.json` now type-checks.
- **SQLite history keeps the sample time** (spec 021): samples are stored with their own time like on the other
  DAQ databases (before: the time of the insert), so a gateway backfill lands at its original time; a burst of
  values no longer loses the samples that arrived while the previous write was running.
- **No empty `device-values` messages** (spec 021): a view gets values only for the tags it subscribed to; before,
  every change sent an (often empty) message to every view of the project.
- The editor shows who is editing each view on every server of a PostgreSQL project store, not only on your own
  server. The servers exchange their editors over the store (PostgreSQL NOTIFY), and the editors of a server that
  stops disappear within 30 seconds. See [Editing together](docs/HowTo-Editing-Together.md).
- The version number comes from the commit: `<major.minor.patch>-<commit count>`. A server run from a git
  checkout reports the version of its commit; a client build writes the version of the commit it is committed in
  to `server/` and `client/package.json` (`tools/version.js`). Docker builds and shallow clones keep the
  version written in `package.json`.
- An API key bound to a gateway (Setup → API Keys → Bound gateway) is now refused on the REST API and the
  Node-RED editor (HTTP 403): it is the gateway's connection credential, so a key stored on an edge device no
  longer gives admin access to the main server. Unbound keys are unchanged. Use a separate, unbound key for REST
  clients.
- Element visibility function (specs 008/013): an element the function does not show to the user is now removed
  from the view and never bound to its tags, instead of being created and hidden with `display: none` (it could
  be shown again from the browser's developer tools). Elements hidden by the static Hide flag are unchanged.
- Gateway backfill is delivered at least once: the main server confirms each chunk and the gateway deletes it
  from its buffer file only then, so samples sent just before the link drops are sent again instead of lost.
  A gateway connected to an older main server (no confirmations) keeps the previous behavior.
- Security on: browsers whose user may not access the running project, guests included, no longer receive its live
  data; their tag writes are refused (`set-unauthorized`) and their DAQ queries get an `unauthorized` error.
- Scheduler set/toggle/script values follow the tag subscriptions (`broadcastAll: false`) like device values,
  instead of going to every browser.

### Fixed
- **Code paths that referenced undefined names** (found with ESLint `no-undef` on the server, not reached by the
  tests): the internal-tags device (`fuxaserver`) threw at its third overlapping poll instead of clearing its values;
  `runtime.checkPermissionEnabled` threw for a user without roles (undefined `st`) and for a missing context
  permission; `utils.isPlainObject` always threw (lodash internals that don't exist here); the S7 driver's bit helpers
  were implicit globals and its unused `_writeDB` resolved an undefined name; the report job leaked `pdfDoc` and
  `content` as globals. Also: unreachable code in the GPIO driver, duplicate keys in the project module, the BOOL
  parsers of Modbus and S7 written with explicit precedence (same result), and the client's four lint errors (unused
  imports, an empty `ngOnInit`). Regression tests in `test/runtime/latentReferenceErrors.test.js`.
- **Settings saved but not used (spec 023)**: the dialog's OK applied the rate limits and the Node-RED unsafe modules
  only in memory, where they were unused until a restart, and the restart lost them (not read from `mysettings.json`).
  They are server settings now, saved for the next start.
- **A setting could stop FUXA-B from starting (spec 023)**: OK could turn off the authentication or the refresh-cookie
  sign-in while single sign-on was on, and the next start failed the OIDC check. OK now refuses it with the reason.
- **Dialogs that could not be moved or could be lost (spec 024)**: six dialogs with a title (EtherNet/IP module and
  tag, projects, info, sign-in, recipe progress) and five without one (view dialog, date range, user information,
  scheduler confirmation; the webcam player moved by its video) could not be moved by a title; no dialog moved on a
  touch screen; a dialog dragged past the edge of the window could only be closed with Escape or a reload.
- **OK / Cancel off-screen (spec 023)**: long tabs of the Settings dialog (Scaling) pushed the buttons below the
  screen; the content now scrolls inside the dialog.
- **Redis password in the settings (spec 022)**: `GET /api/settings` returned `scale.redis.password` to
  administrators and the whole `scale` block, password included, to every other user. The password (also one
  in the URL, the Sentinel password and TLS material) is no longer sent; users who aren't administrators get no
  `scale`. The dialog's OK no longer writes `scale`, `liveValues` or `daqQueue`.
- **`scale`, `liveValues` and `daqQueue` in `mysettings.json` were ignored** at start (only `settings.js` was
  read); they are read now, over `settings.js` (spec 022).
- **Scaled mode Redis check**: an unreachable Redis was reported as `Connection is closed.`; the log and *Test
  Redis* now give the connection error (e.g. `connect ECONNREFUSED 10.0.0.5:6379`).
- **The tag list showed an old value and timestamp as if they were live**: the device list wrote the live values
  (value, timestamp, quality, error) into the project's tag objects, so saving the project stored them and the
  list showed them again after a restart (for example a pressure of 1.23 dated nine days earlier while the
  device sent nothing). The list now keeps the live values apart, shows them only, sorts by them, and saving no
  longer stores them. Copies stored by earlier versions stay in the project but are not shown.
  (`docs/HowTo-Devices-and-Tags.md`, client test `device-list-live-values.test.cjs`)
- **The Modbus log said `data loaded (0)` for every device**: the count of loaded tags was never incremented.
- **A Modbus device showed "connected" while its PLC did not answer**: a failed read of a memory area was only
  logged, and the polling then reported `connect-ok` and sent the old values again. When every read of a polling
  fails the device now reports `connect-error` and sends no values; it goes back to `connect-ok` at the next
  successful read. A device with only some areas failing stays connected (`docs/HowTo-Devices-and-Tags.md`).
- **Tag values stopped updating in the views and the device list** (spec 021 value dispatcher): most drivers
  (Modbus, S7, EtherNet/IP, HTTP, IoT HTTP, GPIO, webcam, FUXA server) send their values in an array indexed by
  tag id, whose length is 0; the dispatcher and the scaled-mode bus walked it as a list and sent nothing, without
  an error. They now read the values with `Object.values` whatever their shape. Tests send values the way the
  drivers do.
- **The application stayed on "Loading..."**: the gateway panel of the Plugins dialog (spec 020) wrote a
  failed plugin as `{{ name }}@{{ version }}`; since Angular 17 `@{` opens a control-flow block, the template
  did not compile and the client never started. The `@` is now inside the expression, and a client test
  (`template-control-flow.test.cjs`) fails on any `@{` in a template.
- **Gateway backfill is stored once also after a main server restart or failover (spec 019)** — the
  main server asks DAQ which timestamps of a backfill chunk it already holds (one query per tag
  and chunk) and drops those samples, so a chunk sent again after a restart, or to the other server
  of a high-availability pair, is not stored twice.
- **A slow visibility view no longer holds up the SQLite project store (spec 019)** — on SQLite the
  rule rows are read on a read-only connection of their own, interrupted after 5 s like the
  PostgreSQL statement timeout; the elements of that view stay hidden, the other bindings are
  decided.
- **The server starts again after a settings version change** — when `settings.default.js` has a
  newer `version` than `_appdata/settings.js` (1.7 in this release), the defaults are merged in at
  start; the merge called itself by a name that doesn't exist, so the server stopped with
  "Error loading settings file … {}". The merge works again, and a settings error now logs its
  message instead of `{}`.
- **Gateway backfill: a chunk sent again is no longer stored twice (spec 016)** — when the
  confirmation of a backfill chunk is lost with the link, the gateway sends the chunk again; the
  main server now remembers the last 50000 backfill samples of each gateway (device, tag,
  timestamp, across its reconnections) and drops the repeats. A main-server restart or
  failover between receiving and confirming a chunk can still store a sample twice.
- **Editing together: saves of the same item on two servers at the same moment** — on a
  PostgreSQL store the revision check and the write of an item now hold an advisory lock shared
  by every server of the store (ADR-005 of spec 003), so the second save gets the 409 conflict
  instead of overwriting the first. Servers of an older version don't take the lock.
- FUXA App DB SQL node: the whole alarm history of the project was read into memory for every query, also for
  queries of devices, recipes or scheduler. The `alarms` and `chronicle` tables are now filled only when the
  query names them.
- DAQ SQLite storage: `close()` now resolves once the database files are released (Windows test cleanup
  failed with EBUSY now and then).
- SQLite project storage: an alarm write and a project save started together could break each
  other. The alarm state (spec 007) shares the project database connection, where a second
  `BEGIN` failed and its `ROLLBACK` undid the save already open. Transactions on that connection
  now run one after the other, and a single write (e.g. saving one view) waits for the open
  transaction instead of joining it, where a rollback undid it too (a backup before a project
  delete or import failed the same way).
- After a project storage switch or a project rename, the alarm restart closed and re-opened the
  whole project storage under the restarting runtime. Only the project module re-opens it now.
- Plugin install recovery (ENOTEMPTY retry) deleted all of `_pkg/runtime/node_modules`, i.e.
  every installed plugin, when npm's error named no package of the runtime (e.g. `EACCES` on the
  npm cache), and on Windows it never recognized the package path, so it always did. It now
  removes only the package named in the error, and otherwise retries without deleting anything.
- Gateway scale scripts: `$getTag`, `$setTag`, `$getDevice` & co. searched the devices of every
  project on the gateway, so with a project copied to a new name (same device and tag ids) a
  script could read or write the other project's device. They now see only the devices of the
  script's own project.
- Gateway backfill samples overwrote the hub's current values of a device; they now go to DAQ
  only, so a proxy that connects before the next snapshot starts from the live values.
- Element visibility: for `?projectId=` with an all-digit project name (e.g. `2024`), the
  visibility function received the internal project row id instead of the name, so no
  visibility row matched and bound elements stayed hidden.
- Users store: each users reload (project storage switch) leaked the previous SQLite handle on
  `users.fuxap.db` (on Windows the file stayed locked).
- Server tests that failed on Windows: POSIX permission bits checked on the gateway cache file,
  and a test folder removed while SQLite was still closing the users database.
- A tag bound to several variables of an SVG widget updated only the first one: `HtmlImageComponent.processValue`
  used `find` on the widget bindings, so the other variables bound to the same tag stayed stale. All matching
  bindings now receive the value. (The widget color tests also need the real `RepeaterComponent` in their
  harness now that the editor saves views through its `stripRenderedContent`; with Chromium installed the full
  client suite passes.)
- Running a script by an id that does not exist crashed the script module with
  `TypeError: Cannot read properties of undefined (reading 'name')`. It now throws a named
  `script '<id>' not found!` error, which callers log and handle (scale-script calls pass the raw value through).
- Installing a plugin could fail for good with `ENOTEMPTY: directory not empty, rmdir .../_pkg/runtime/node_modules/moment/locale`:
  npm rewrites the whole isolated runtime tree on every install, and on the container overlay filesystem (or when a
  server stop interrupts an install) it can leave a package half-deleted, after which every install failed the same
  way. Installs and uninstalls now run one at a time, and on such a transient filesystem error the incomplete
  package npm points at is removed and the install retried, so the next install recovers by itself. Until this fix,
  delete the leftover package folder (for example `_pkg/runtime/node_modules/moment`) and install again.
- With `secureOnlyEditor` (only the editor secured), the views show the live values of the running project without
  a sign-in, even when the project is restricted to some groups. Before, a browser that wasn't signed in got "You
  have no access to the running project" and no values (docs/specs/001-project-live-updates ADR-005).
- Project storage switch to another database: the users signed in before the switch stayed signed in with their
  local session. A user with the same name in the new database (for example `admin`) got its rights without its
  password, and the users cache kept the local users. Now the sessions (tokens, refresh cookies, sockets) are tied to
  the users store that signed them in: after the switch they are no longer valid, the signed-in browsers get
  `users-store-changed` and sign out, and the editor asks to sign in with an account of the new database. A switch
  between two PostgreSQL databases or schemas now also loads the users of the new one (before, only a SQLite ↔
  PostgreSQL switch did). See docs/storage-migration.md "Users after a switch".
- Editor: opening the editor before signing in looped (the project revisions answered `401`, which signed out and
  reloaded the project, which asked for the revisions again). The loop used up the API rate limit, and then the
  sign-in itself was refused with `Too many requests`, which looked like a wrong password.
- Deleting an item (view, device, text, alarm, script, ...) that the server did not have in memory, for example one
  added by another server on the same PostgreSQL store, wrote the item to the store again instead of deleting it.
- The runtime start never finished when the jobs manager was started (its `start()` never resolved): with the new
  start sequence the server did not open its port.
- High availability: when the lease could not be renewed, the active server stepped down only after the lease had
  expired, so a standby that took over could run in parallel for a few seconds, and a lease query that hung never
  stepped down. The active server now steps down before its lease can expire, and the lease queries time out.
- High availability: after opening another project, the server kept the role it had for the old project until its
  next claim. It now claims the lease of the new project at once and releases the old one, so the old project's
  standby takes over without waiting for the lease to expire.
- Editing together: an editor moved to another project (project switch) still showed, in the new project, as
  editing a view of the old one, and the old project's editors were not told it had left.
- Several projects running: a running project whose first start failed (store not reachable) stayed in `error`
  until the server restarted; the next device save or store change now starts it.
- `POST /api/projectData`, `POST /api/project` and `POST /api/settings` never answered when the runtime failed to
  apply the saved change (the browser waited forever). The change is saved, so they answer and log the failure.
- PostgreSQL: several FUXA starting at the same time on a new (empty) schema failed with
  `duplicate key value violates unique constraint` (the `CREATE SCHEMA/TABLE IF NOT EXISTS` of the project
  storage, users and DAQ storage ran in parallel). The table creation is now serialized with a PostgreSQL
  advisory lock per schema (per table for the DAQ), and the project row is inserted with `ON CONFLICT DO NOTHING`.
- Runtime side menu: a project saved without menu colors (the demo project, older projects) showed white text on
  the light default background; the missing colors now use the defaults.
- `/api/projectdemo` failed: `project.demo.fuxap` started with a UTF-8 BOM. The BOM is removed from the file and
  skipped when the file is read.

### Docs
- New page **Code architecture** (docs/Code-Architecture.md): how the server (start sequence, runtime, events and
  socket events, project, devices, live values, DAQ, managers, security, REST routers, several servers, files,
  tests) and the client (start, routes, folders, services, how a view shows live values, how the editor saves,
  tests and build) are organised.
- **High availability and scaled mode, step by step** (HowTo-High-Availability, HowTo-Scaling): the database, putting
  the project in PostgreSQL and opening it on the other servers, the files each server keeps (API keys, images,
  uploads, history), the settings per server, the log lines and health checks to verify, an HAProxy configuration
  (health check, sticky sessions for the fronts), the gateways, failure tests, adding and removing workers, updates,
  a Docker Compose trial cluster and troubleshooting tables. `GET /api/scale/status` no longer claims to list each
  server's version (use `GET /api/version`). Known limitations: the data that stays on each server.
- **Every option of the editor's new Settings tabs** (Settings › From the editor): System (refresh-cookie sign-in),
  Server, Single sign-on, Availability and Scaling, each field with its settings key, default, allowed values, what it
  does and whether it applies at once or at the next start.
- "Why FUXA-B" on the documentation home page and in the README: why the fork exists, with the quote on moving
  from something that works for one to something that works for many.
- New page "Using the SCADA features" (docs/Using-FUXA-B.md): first sign-in with the default account, and how to use
  gateways, several running projects, editing together and high availability step by step. Getting Started is in
  the docs menu.
- New editor screenshots (Setup rail, views, layout, project menu, home) and the Setup rail paths in the
  HowTo pages; screenshots of the Repeater (data, DB line test, settings, runtime) and of Project storage.

## 1.3.7-3222 - 2026-11-25

### Added
- Repeater → **Layout**: the items are in a flex box: direction (column / row), wrap, gap (px), justify and
  align. The default (column, no wrap, no gap) shows the items as before.
- Several FUXA on the same PostgreSQL project (database and schema): a change on one FUXA is applied on the
  others (PostgreSQL `LISTEN`/`NOTIFY`): they reload the project (restart the runtime for devices, alarms,
  notifications, scripts, reports) and their views reload it, the editor asks to reload. See
  docs/storage-migration.md "Several FUXA on the same project".

### Fixed
- Settings → DAQ storage: the credentials are handled as the project storage PostgreSQL login: the editor
  shows the user name and *(saved)* for the password/token (never sent to the browser), an empty
  password/token keeps the saved one. Before, saving the settings with only the user name filled in lost
  the saved password.
- DAQ PostgreSQL: the schema is created if it does not exist (as the project storage).
- Repeater: the controls drawn by a component (gauge, chart, graph, slider, switch, table, scheduler, recipe,
  panel) were not displayed in the items (the repeated view SVG holds only their empty container). They are
  created for every item and bound to their tags, also `@` item tags (e.g. a gauge with tag `@tags.Level`).

## 1.3.7-3221 - 2026-11-24

### Added
- Setup → Settings → Project storage: **Use project in storage** opens the project already saved in PostgreSQL
  (for example by another FUXA) without copying the current one over it (`POST /api/project-storage/switch`
  `{ mode: 'use' }`, refused when the database/schema has no project). **Test connection** tells whether there is
  a project (views, devices). See docs/storage-migration.md "Connect a new FUXA to a project already in PostgreSQL".

## 1.3.7-3218 - 2026-11-23

### Added
- Repeater **FUXA Project DB**: the current tag values, `devices.tagList` (as in the FUXA App DB, its entries are
  live tags in the Repeater) and `tags.tagValue`, `tags.timestamp`, `tags.tag` (`{ id, name, value, timestamp }`,
  live tag field).

## 1.3.7-3215 - 2026-11-23

### Changed
- Repeater: the storage list shows the **FUXA Project DB** of the selected project storage only, **(SQLite)** or
  **(PostgreSQL)**. **FUXA Project DB (PostgreSQL)** now queries the project (sanitized, as temporary tables of
  the query, PostgreSQL syntax) together with your own tables, with the reader login.

### Added
- Setup → Settings → Project storage: **Repeater reader login** (user, password), checked before saving
  (`POST /api/project-storage/reader`).

### Fixed
- The Repeater line dialog showed the translation keys of the Test button and of the hints.

## 1.3.7-3212 - 2026-11-23

### Changed
- Repeater **FUXA Project DB**: the tables have the columns `id` (the key of the item, was `name`), `name` (the name
  of the item), `value` and one column per item property (`devices.type`, `devices.enabled`, ...), and a new
  `tags` table with the tags of all devices (`deviceId`, `deviceName`, `address`, ...).

### Added
- Repeater data line dialog: **Test** button that runs the SQL not saved yet (admins, `POST /api/daq/sql/test`) and
  shows the row count and the first rows, or the SQL error (before, a wrong query only showed an empty Repeater).

## 1.3.7-3209 - 2026-11-23

### Added
- Repeater **FUXA Project DB**: a DB line can query the project of the selected project storage (SQLite or
  PostgreSQL) as SQL tables (`views`, `devices`, `alarms`, ..., columns `name`, `value`). The rows are the project as
  the viewer gets it (views filtered by permission) without credentials, with the same sanitizer as `/api/project`,
  also for admins; `devicesSecurity` is never available. Read-only, in a temporary in-memory database.
- Repeater **FUXA Project DB (PostgreSQL)**: with the PostgreSQL project storage, read-only queries on the other
  tables of that database with a separate login (`storage.postgres.reader`). Refused when that login is superuser
  or can read the FUXA project tables; one statement per query, read-only transaction, statement timeout.

### Fixed
- The Repeater DB lines could query only the DAQ storages and the local SQLite FUXA App DB, not the project
  database selected in Setup → Settings → Project storage.

## 1.3.7-3206 - 2026-11-23

Merged with the upstream FUXA **1.3.6** release (security fixes: device property requests and device
configuration in the project restricted to admins, DAQ query limits, scheduler jobs reconciled with permissions,
initial view and login fixes).

### Added
- Remote FUXA servers (horizontal scaling): the **FuxaRemote** connection uses another FUXA server, started and
  configured on its own with its devices, and mirrors the remote tags chosen in a browse dialog (remote devices and
  their tags). All the tags of a connection are read with one request per polling, writes go to the remote tag,
  the API key is kept in the device security store. After 3 failed pollings the values are cleared and the
  connection reconnects. See [docs/HowTo-Remote-FUXA.md](docs/HowTo-Remote-FUXA.md).
- `POST /api/remote/values` (many tag values in one request) and `GET /api/remote/browse` (devices and tags without
  the device settings), admin or API key only, used by the FuxaRemote connection.
- Project storage in PostgreSQL: `settings.storage.type = 'postgres'` saves the project (views, devices,
  scripts, alarms, ...) in the database of `settings.storage.postgres` instead of `_appdata/project.fuxap.db`.
  The default stays `'sqlite'`: existing installations are unchanged.
  See [docs/storage-migration.md](docs/storage-migration.md).
- `npm run migrate-storage -- --from sqlite --to postgres`: copies an existing SQLite project to PostgreSQL
  in one transaction (read-only source, refuses a non-empty target without `--force`, `--verify`).
- Switch the project storage from the editor (**Setup → Settings → Project storage**) or by changing
  `storage.type`: the project is copied automatically to the new storage, SQLite → PostgreSQL and back; the previous
  content of the target is saved as a backup (`project.fuxap.backup-<time>.db` / schema `prjstorage_backup_<time>`).
- Single sign-on with OpenID Connect (`settings.oidc`, disabled by default): "Sign in with SSO" in the login
  dialog, authorization code flow with PKCE, state and nonce, ID token signature checked with the IdP keys.
  The identity (`sub`) is mapped to a FUXA user (new `oidc_sub` column in `users.fuxap.db`, added only when
  OIDC is enabled), FUXA issues its own token through the refresh cookie flow. Requires `secureEnabled` and
  `enableRefreshCookieAuth`; FUXA does not start with an invalid OIDC configuration.
  See [docs/oidc-security.md](docs/oidc-security.md).

### Fixed
- `GET /api/settings` returned the PostgreSQL project storage password; it is removed (only `storage.type` for
  non-admin users). The OIDC client secret is never returned.
- The settings written to the log on start (`daqstorage: settings - ...`) contained the JWT secret, the SMTP,
  DAQ and PostgreSQL passwords and the OIDC client secret; they are removed (one sanitizer for the API and the log).

### Changed
- The project storage is a pluggable backend (`server/runtime/project/storage`, selected like the DAQ
  storage); `prjstorage.js` keeps its API and forwards to the selected backend. The SQLite backend is the
  previous code, unchanged.
