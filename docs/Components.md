# What each component does

This page explains the parts of bSCADA one by one: what each part is for, where it runs, where it keeps its data and
where you configure it. To put the parts together for a plant, see [Setup scenarios](Setup-Scenarios.md). For the
direction of the project, see [Architecture and roadmap](Architecture.md); for the source code, see
[Code architecture](Code-Architecture.md).

```
   browsers: editor (/editor) and views (/, /home)          other systems: REST API, Node-RED, ODBC
                    │  HTTP + socket.io                                │
                    ▼                                                  ▼
 ┌──────────────────────────────── bSCADA server (Node.js) ─────────────────────────────────┐
 │ web server · users and security · project · live values · devices (drivers, plugins)    │
 │ history (DAQ) · alarms and notifications · scripts · scheduler · recipes · reports       │
 │ gateway hub · high availability · scaled mode                                            │
 └───────┬───────────────────────┬───────────────────────────┬─────────────────────────────┘
         │                       │                           │
  project store            history store               devices: PLCs, OPC UA, MQTT, ...
  (SQLite or PostgreSQL)   (SQLite, PostgreSQL,        directly, or through gateways
                            InfluxDB, QuestDB, TDengine)
```

## The server

The server is one Node.js process, started with `npm start` (or `node main.js`) in the `server` folder, by the desktop
app, by the headless binary or by the Docker image. It does everything: it serves the editor and the views, keeps the
project, talks to the devices, records the history and runs the alarms, scripts and scheduler. A small plant needs
nothing else.

It listens on port **1881** by default. Change it with `--port`, the `PORT` environment variable or `uiPort` in the
settings. To serve it below a sub-folder of a web site (`https://example.com/bscada/`) give a base path
(`--basePath`, `BASE_PATH` or `basePath`); see [Installing and Running › Under a reverse proxy](Installing-and-Running.md#under-a-reverse-proxy).

**Where it keeps its data.** Next to the code, in the `server` folder, or in the folder given with `--userDir`
(the `userDir` environment variable): keep the data apart from the code by giving a user directory.

| Folder | What is in it |
|---|---|
| `_appdata` | `settings.js`, `mysettings.json` (settings saved from the editor), the SQLite project store `project.fuxap.db`, the users `users.fuxap.db`, the API keys `apikeys.fuxap.db`, the recipe data, uploaded files (`_upload_files`), on a gateway its cached configuration and backfill file |
| `_db` | The history (DAQ) when it is stored in SQLite: one file per device and period |
| `_logs` | The server logs, among them `api.log` with the HTTP requests |
| `_images` | Images uploaded in the editor (resources) |
| `_widgets` | Widgets added to the library |
| `_reports` | The generated PDF reports |
| `_pkg` | Plugins installed from **Settings → Plugins** (drivers such as Modbus, OPC UA), and `_pkg/offline` for offline bundles |
| `_webcam_snapshots` | Pictures taken by webcam devices |

Back up these folders (or the PostgreSQL database, see below) and you can rebuild a server on another machine.

## The editor

The editor is the engineering tool, opened at `/editor` in a browser. An engineer builds the project there:
connections and tags, views (drawings with shapes, controls, charts, widgets), the layout and navigation menu, alarms,
scripts, the scheduler, recipes, reports, users and the settings. Every item is saved to the server as soon as it is
changed; there is no separate "deploy" step, the views follow the change at once.

Only administrators may edit (security is on by default, sign in with `admin` / `123456` and change that password at
once). Several engineers can edit the same project at the same time: each item is saved with the version it was loaded
with, and a save based on an old version is refused instead of overwriting someone else's work (see
[Editing together](HowTo-Editing-Together.md)).

## The views (runtime HMI)

The views are what operators use: the pages drawn in the editor, shown with live values, at `/` (the start view set in
**Design → Layout**) or `/home`. A view shows tag values, lets the operator write set points, acknowledge alarms, run
recipes and open charts of the history. The header and side menu come from the layout
([UI Layout](HowTo-UI-Layout.md)); the side menu can also be filled from a database ([Repeater](HowTo-Repeater.md)).

By default the views need no sign-in (`secureOnlyEditor: true`): anyone who reaches the address sees them. Turn
`secureOnlyEditor` off to make operators sign in, and use groups or roles to decide who may see a project, a view or an
element and who may write a tag. On a panel PC the views are usually shown full screen by the desktop app or a kiosk
browser (see [Setup scenarios › A panel PC](Setup-Scenarios.md#a-panel-pc-at-the-machine)).

## The project and the project store

A **project** is everything the editor builds: views, connections and tags, alarms, scripts, texts, recipes,
notifications, reports, the layout and the project settings. A server has **one open project**: the editor works on
it, and it runs. Other projects of the same store can also run at the same time (see
[Several projects running](#several-projects-on-one-server)).

All the projects live in one **project store**:

* **SQLite** (default): the file `_appdata/project.fuxap.db`. Nothing to install; fine for one server.
* **PostgreSQL**: one schema of a PostgreSQL database. Needed as soon as more than one server works on the same
  project (editing from several servers, high availability, scaled mode), and convenient when the database is already
  backed up and monitored by IT.

The store also holds the alarm state and history and the schedulers of each project, the plugins the project needs,
and (with PostgreSQL) the users, roles and security settings, so every server of the store shares them. Several servers
on one PostgreSQL store see each other's changes at once (PostgreSQL `LISTEN`/`NOTIFY`). Switching between SQLite and
PostgreSQL is done from the editor and copies the project: see [Project storage migration](storage-migration.md) and
[Project storage schema](storage-schema.md).

A project can also be exported to and imported from a file ([Save/Load Project](HowTo-save-load-Project.md)).

## Settings

The server reads its settings at start from `_appdata/settings.js`, created from the defaults at the first start.
An administrator changes most of them in the editor (**Settings**, gear icon); those are saved in
`_appdata/mysettings.json` and win over `settings.js`. Some settings apply at once, others at the next start: the
dialog says which. A few settings stay in `settings.js` or the environment, because a wrong value could make the server
unreachable (port, base path, HTTPS, folders, gateway role). Environment variables (`PORT`, `BASE_PATH`, `FUXA_*`) win
over both, which is handy for services and containers. Every setting: [Settings](Settings.md).

## Connections (devices), tags and drivers

A **connection** (called *device* in the code and the API) is one link to an external system: a PLC, an OPC UA
server, an MQTT broker, a database, a web service. Its **tags** are the values read from or written to it. Views,
alarms, scripts and history all work with tags, never with the device protocol directly.

Each connection type has a **driver** that polls or subscribes to the device and reports the values and the
connection status (`connect-ok`, `connect-error`, `connect-off`). The drivers in bSCADA:

| Group | Types |
|---|---|
| PLCs and fieldbus | Modbus RTU/TCP, Siemens S7, Ethernet/IP (Allen-Bradley, Omron, generic), Mitsubishi MELSEC, Beckhoff ADS, BACnet, GPIO |
| Industrial IT | OPC UA, MQTT, SNMP, Redis, ODBC (SQL databases), web APIs (WebAPI) and HTTP pushes from IoT devices (IoTHTTP) |
| bSCADA itself | the built-in `FUXA` server device (server tags and the status of the connections), *internal* tags kept in the browser, **FuxaRemote** (tags of another bSCADA server), webcams |

Protocols without a driver can still be reached from a server script (for example a WebSocket client, see
[WebSockets](HowTo-WebSockets.md)) or from [Node-RED](HowTo-Node-Red.md).

Some drivers need an npm package that is installed as a **plugin** (**Settings → Plugins**; Modbus and OPC UA are
examples). A plugin installed there is recorded in the project store, so other servers of the store install it too.
How to add connections and tags: [Devices and Tags](HowTo-Devices-and-Tags.md); special cases: [ODBC](HowTo-ODBC.md),
[SNMP](HowTo-SNMP.md).

A connection is read by exactly one place: the server itself, or the [gateway](#gateways) named in its **Gateway**
field.

## Live values

The browsers get the live values over **socket.io** (a WebSocket connection to the server). A view subscribes to the
tags it shows; the server sends each changed value only to the views that show it and may read it, grouped every
100 ms by default (`liveValues.windowMs`). Writes from the views go back the same way. Every browser joins the
channel of the project it uses, so users of one project never receive the values of another. A reverse proxy in
front of bSCADA must pass the WebSocket upgrade, or the views show no values.

## History (DAQ)

The history (DAQ, data acquisition) records the tag values over time, for charts, history tables, reports and
scripts (`$getHistoricalTags`). Per tag you choose whether it is recorded, on change or at an interval. The samples go
through a write queue and are written in batches, so a slow database never slows the live values; when the database
is down the queue keeps up to 100 000 samples and writes them when it is back.

Where it is stored (**Settings → DAQ storage**):

* **SQLite** (default), in `_db`, with a retention time. Good for one server.
* **PostgreSQL**, optionally on the project store's own connection, so there is only one database to run.
* **InfluxDB**, **QuestDB** or **TDengine** for large amounts of data.

With several servers (high availability, scaled mode) all of them must write the same history database, so use one of
the database options, not SQLite.

## Alarms and notifications

An **alarm** watches one tag and has up to four levels (High High, High, Low, Message), each with a condition, a
delay and a text. Active alarms appear in the alarm list of the views, where operators acknowledge them; every change
is kept in the alarm history in the project store. An alarm can also run actions: show a popup, set a tag, run a
script. **Notifications** send the alarms by e-mail (**Settings → SMTP**). See [Setup Alarms](HowTo-setup-Alarms.md)
and [Configure Events](HowTo-configure-events.md).

## Scripts

Scripts are JavaScript functions written in the editor (**Automate → Scripts**). A **server** script runs on the
server: called from a control or an event, or run on its own at an interval, at set times, or once at start. It reads and writes tags (`$getTag`,
`$setTag`), reads the history, changes the view of the browsers and sends messages. A **client** script runs in the
browser of the user who triggered it. Scripts are the place for logic the PLC does not do: calculations, sequences,
integration with other systems. Which system functions a non-administrator may call from the views is set per project.
See [Configure Script](HowTo-configure-Script.md).

## Scheduler

The scheduler switches tags on and off at times of day, on chosen weekdays or days of the month, and can run actions
(set a value, run a script) when an event starts or ends. Operators manage the schedules in the scheduler widget of a
view. The schedules are kept in the project store. See [Scheduler](HowTo-Scheduler.md).

## Recipes and reports

A **recipe** is a named set of tag values (set points of a product, a batch): the operator downloads it to the
machine in one action or uploads the current values into it. See [Recipes](HowTo-Recipes.md). A **report** is a PDF
built at a set period (daily, weekly, ...) from tag values, history and alarms, stored in `_reports` and optionally sent
by e-mail. Both run only for the open project.

## Users, groups, roles and security

Security is on by default: the editor needs a signed-in administrator. Users are kept in the users store
(`_appdata/users.fuxap.db`, or the PostgreSQL store). Each user has **groups** (viewer, operator, engineer, ...
administrator) or, with `userRole: true`, **roles** you define. Groups and roles decide who may open a project or a
view, see an element and write a tag. The browser gets a short sign-in token (`tokenExpiresIn`) signed with
`secretCode`; set your own secret, because anyone who knows it can make tokens.

Other ways to sign in or connect:

* **API keys** (**Setup → API Keys**) let programs and gateways call the server. A key gives administrator rights; a
  key can be bound to one gateway.
* **Single sign-on** with the company's identity provider (Keycloak, Entra ID, Okta, ...) over OpenID Connect, with
  the provider's groups mapped to bSCADA groups. See [Single sign-on (OIDC)](oidc-security.md).
* The REST API is described at `/api-docs` when Swagger is turned on in **Settings → System**.

## Plugins

Plugins are npm packages that bSCADA installs into `_pkg` while it runs: mostly device drivers, also packages your
scripts need. Install them from **Settings → Plugins**, which records them in the project store so every server and
gateway of the store gets them; or with the command `npm run plugins` (server stopped). Without internet access use a
registry mirror (`plugins.registry`) or offline bundles (`npm run plugins -- pack`). See
[Settings › Plugins](Settings.md#plugins-and-the-project-store) and [Gateways › Plugins](HowTo-Gateway.md#plugins-on-a-gateway).

## Node-RED

Node-RED is a flow editor for integrations, built into bSCADA (preinstalled in the Docker image) and turned on in
**Settings → System**. It runs inside the bSCADA process at `/nodered`, with its dashboard at `/dashboard`, and comes
with bSCADA nodes to read and write tags, react to alarms and events, query the history and run scripts. Use it to
connect bSCADA to systems it has no driver for, or to build logic visually. See [Node-RED](HowTo-Node-Red.md).

## Gateways

A **gateway** is bSCADA started with the role `gateway`: no web server, no editor, no views. It reads the
connections that name it in their **Gateway** field and sends their values to the main server; the main server sends
the writes back to it. It opens the connection itself (a WebSocket to `<server>/gateway`), so the plant network needs
no open inbound port. Its configuration comes from the main server; it keeps a copy, so it restarts and keeps reading
even when the main server is down, and it buffers the changes to backfill the history when the link is back.

Use a gateway when the devices are in a network the main server can't reach (plant floor, NAT, firewall), or to
take the polling load off the main server. The **gateway hub** on the main server accepts them; `GET /api/gateways`
lists them. See [Gateways](HowTo-Gateway.md).

## FuxaRemote: another bSCADA as a connection

**FuxaRemote** is a connection type that reads the tags of another, complete bSCADA server (with its own editor and
views). Use it when every site needs its own local HMI that keeps working on its own, and a central server shows a
chosen part of every site. The central server connects to the sites, so each site needs an open port. Compared with
gateways: [Gateways and FuxaRemote](Architecture.md#gateways-and-fuxaremote). See
[Remote bSCADA servers](HowTo-Remote-FUXA.md).

## Several projects on one server

Besides the open project, a server can keep other projects of its store running (`runtimeProjects`, or **Settings →
Availability**). Each runs its own connections, history, alarms, scripts and schedulers, and its views are opened with
`?project=<name>`. Use it when one server serves several lines or buildings that are separate projects. See
[Several projects running](HowTo-Project-Runtimes.md).

## High availability

With high availability, two or more servers share one PostgreSQL store. One is **active** and does the processing
(devices, history, alarms, scripts, scheduler); the others are on **standby**, ready, and take over within about
15 seconds when the active one stops or loses the database. The active server holds a lease in the database, so two
servers never process at the same time. A load balancer sends the users to the active server with the health check
`GET /api/ha/health`, and gateways given every server address follow it. See
[High availability](HowTo-High-Availability.md).

## Scaled mode

For projects beyond what one server carries (about 30 000 tags), the scaled mode spreads one project over several
servers: **front** servers serve the editor, the views and the API, all active behind a load balancer; **workers**
read the devices, split between them in shards, and run the history, alarms, scripts and schedulers. They share the
values and commands over **Redis** and coordinate through the PostgreSQL store. See
[Scaling out](HowTo-Scaling.md) and [Scaling benchmarks](Scaling-Benchmarks.md).

## Ways to install

| Package | What it is | Good for |
|---|---|---|
| Desktop app (Electron) | The server and a window on the views in one app, for Windows, macOS, Linux | A single PC that is both the server and the screen; trying bSCADA |
| Headless binary | The server in one executable file, no Node.js needed | Small devices and servers where nothing can be installed |
| Docker image `ghcr.io/bogdanvaduva/bscada` | The server with ODBC drivers and Node-RED, data in volumes | Servers, gateways, clusters |
| From source (`npm start` in `server`) | The server on a Node.js 22 you install | Servers you manage yourself, development |

All of them are the same server; the setup scenarios below work with any of them. See
[Installing and Running](Installing-and-Running.md).

## Which part runs where

| Part | Single server | Gateway | HA standby | Scaled front | Scaled worker |
|---|---|---|---|---|---|
| Editor, views, REST API | Yes | No | Yes (no live values) | Yes | No |
| Reads devices | Yes | Its own only | No | No | Its shards |
| History, alarms, scripts, scheduler | Yes | Scale scripts only | No | No | Yes (one worker: alarms, scripts, scheduler) |
| Gateway hub | Yes | No | Refuses gateways | Yes | No |
| Needs PostgreSQL | No | No | Yes | Yes | Yes |
| Needs Redis | No | No | No | Yes | Yes |
