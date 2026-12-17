# Code architecture

This page describes how the code of bSCADA is organised: first the server (Node.js), then the client (Angular). It is
written for developers who change the code. The target SCADA architecture and the roadmap are in
[Architecture and roadmap](Architecture.md); the storage tables are in [Project storage schema](storage-schema.md).

```
 browser ──────────────── HTTP (REST, static files) ──────────────┐
   │  Angular client (client/dist)                                │
   └──── socket.io (<basePath>/socket.io): live values, events ───┤
                                                                  ▼
 ┌─────────────────────────────── server (Node.js, server/) ─────────────────────────────┐
 │ main.js        settings, HTTP(S) server, Express, socket.io, start/stop               │
 │ api/           REST routers (auth, project, devices, DAQ, alarms, users, ...)         │
 │ runtime/       the managers: project, devices, live, DAQ, alarms, scripts, scheduler, │
 │                users, plugins, gateway hub, HA, scaled mode                           │
 └──────┬─────────────────────┬─────────────────────┬──────────────────┬────────────────┘
        │ drivers             │ SQL                 │ SQL / HTTP       │ WebSocket (opened by the gateway)
        ▼                     ▼                     ▼                  ▼
   PLCs, OPC UA,       project store          DAQ storage         gateways (bSCADA with
   Modbus, MQTT ...    (SQLite / PostgreSQL)  (SQLite, PostgreSQL, the role 'gateway')
                                              InfluxDB, QuestDB, TDengine)
```

## Server

The server is CommonJS JavaScript for Node 22 (`server/`). Only the reports API (`api/reports`) is TypeScript,
compiled by `tsc` to `server/dist`.

### Start of the process: main.js

`npm start` runs `server/main.js`. In order, it:

1. Reads the command line (`--port`, `--userDir`, `--basePath`) and finds the work folder `_appdata` (under
   `--userDir` or the environment variable `userDir`, else the current folder).
2. Loads `_appdata/settings.js`, created from `settings.default.js` on the first start. When the `version` of the two
   differs, the missing keys are merged from the defaults.
3. Applies `_appdata/mysettings.json` on top: the settings saved from the editor (project storage, DAQ, SMTP, ...),
   the scaling settings (`runtime/scale/settings.js` `fromUser`) and the server settings
   (`runtime/server-settings.js` `fromUser`). The environment (`FUXA_*`) wins over both where it is read.
4. Checks the OpenID Connect settings (`api/auth/oidc/config.validate`).
5. **Gateway role**: when `settings.role` / `FUXA_ROLE` is `gateway`, hands over to `gateway/index.js` and stops
   here: no web server.
6. Creates the HTTP or HTTPS server, socket.io (path `<basePath>/socket.io`) and the Express app: request log,
   CORS (`allowedOrigins`), the static client (`../client/dist`, else `server/dist`), the static folders
   (`_images`, uploads, widgets, webcam snapshots), Swagger (optional) and Node-RED (optional,
   `integrations/node-red`).
7. Calls `fuxa.js`: `init` runs `runtime.init(io, api, settings, logger, events)` and `api.init(server, runtime)`;
   `start` runs `runtime.start()`; then the server listens on `uiPort` (default 1881).
8. On `SIGINT` / `SIGTERM`, `onProcessEnd` stops the runtime and gives up the high availability lease
   (`runtime.shutdown`).

### Layers

| Layer | Folder | Role |
|---|---|---|
| Entry | `main.js`, `fuxa.js`, `basepath.js`, `paths.js`, `version.js` | Process, settings, web server, version `<major.minor.patch>-<commit count>`. |
| REST | `api/` | One router per area, mounted by `api/index.js`. Checks the user, then calls the runtime. |
| Runtime | `runtime/` | The state of the running project and every manager. `runtime/index.js` wires them. |
| Storage | `runtime/project/storage`, `runtime/storage` | Project store backends and DAQ backends. |
| Drivers | `runtime/devices/<driver>` | One folder per protocol. |
| Gateway | `gateway/` (agent), `runtime/gateway/` (hub) | The gateway process, and its endpoint on the main server. |

### The runtime (runtime/index.js)

`runtime/index.js` is the hub of the server. It holds the singletons and is passed to almost every module as
`runtime`:

* **`init`** creates the managers, connects socket.io (authentication by JWT in the handshake, room of the project,
  the socket event handlers) and listens to the runtime events.
* **`start`** opens the project store and the project, then starts the processing (or waits, on a standby server or
  a scaled-mode front).
* **`startProcessing` / `stopProcessing`** start and stop what processes the project: devices, alarms, notificator,
  scripts, scheduler, jobs and the project runtimes. With high availability only the active server processes
  (`onHaRoleChange`); in scaled mode the workers do (`_startScaled`).
* **`update(cmd, data)`** applies a project change (a view, a device, an alarm, ...) to the running managers.
* **`restart`** reloads everything after a project switch or a storage switch.
* **Security**: `_syncSecurity`, `signOutUsers` and the users-store key keep the sessions valid only for the users
  store in use.

The managers talk to each other through the event bus `runtime/events.js`. The drivers emit
`device-value:changed` and `device-status:changed`; the runtime forwards them to DAQ, the alarms, the scripts and
the live channel. The `values` of most drivers are an array indexed by tag id (length 0): read them with
`Object.values` or `for…in`.

#### Socket events

The client and the server exchange these events (names in `runtime/events.js` `IoEventTypes`, same names in the
client's `HmiService`):

| Group | Events |
|---|---|
| Devices | `device-status`, `device-property`, `device-values`, `device-browse`, `device-find-devices`, `device-node-attribute`, `device-webapi-request`, `device-tags-request`, `device-tags-subscribe`, `device-tags-unsubscribe`, `device-enable` |
| History | `daq-query` → `daq-result` / `daq-error` |
| Alarms, scripts | `alarms-status`, `script-console`, `script-command` |
| Scheduler, recipes | `scheduler:*`, `recipe:*` |
| Project, users | `project-changed`, `project-access`, `editor-presence`, `users-store-changed` |
| Other | `host-interfaces`, `heartbeat` |

A socket handler first waits for `requireProject(socket, event)`. Live data goes only through `runtime.live`
(`emitToRunning`, `forEachSocketInRunning`, `emitToAll`) or `runtime.emitDeviceValues`, never `io.emit`
(a test enforces it).

### Project

| Module | Role |
|---|---|
| `runtime/project/index.js` | The open project in memory (views, devices, alarms, scripts, texts, ...). `setProjectData(cmd, value)` saves one item (`ProjectDataCmdType`) and tells the runtime; `getCharts()` answers the Line charts and Bar & Pie charts definitions like `getRepeaters()`. |
| `runtime/project/prjstorage.js` | The project store: SQLite (`_db/project.fuxap.db`) or PostgreSQL (one schema), backends in `project/storage/sqlite` and `project/storage/postgres`. Several projects per store, each row scoped by `project_id`. `switchTo` copies or opens a project in another store; `_appdata/prjstorage.json` records which store holds it. |
| `revisions.js` | A revision (sha1) per item: a save with an old revision answers 409. |
| `external-change.js` | PostgreSQL `LISTEN fuxa_project`: changes saved by another server are reloaded here. |
| `visibility-rules.js`, `navigation-rows.js`, `repeater-url.js` | Element visibility from the database, the navigation rows and URL repeaters filtered per user. |
| `report-params.js` | Charts fed by Repeater data (spec 028): the `@name` parameters of a line's SQL compiled to bound parameters (`?N` SQLite, `$N` PostgreSQL, `IS` uses typed), the period and item values, the row-cap wrap, the URL substitution. Same URL rule as the client's `_helpers/report-rows.ts`. |
| `repeater-rows.js` | The one loader of a saved Repeater line (spec 029): `findLine` / `kindOf` / `queryLine` (a "FUXA Project DB" line built from the project without credentials), `limits` (Rows per load, Time per load), `load` for a period and item (bound parameters, row cap, time limit; errors `not_found`, `timeout`, `query_error`, `load_error`) and `serverProject` for reports. The Repeater GET routes, `POST /api/daq/repeater/rows` and the PDF reports use it. |
| `report-chart-rows.js` | The row rules of a Repeater data chart on the server (spec 029), the same as the client's `_helpers/report-rows.ts` `toChartData` (a parity test holds them equal): time and number parsing, one series per series value (× value column), the palette, the skipped rows. |

Other projects of the store can run at the same time (`runtimeProjects`): `runtime/project-runtime` creates a
`ProjectRuntime` per project, with its own devices, DAQ and, in scaled mode, alarms, scripts and scheduler. Views
choose one with `?project=<name>`.

### Devices

* `runtime/devices/index.js` is a factory (`create()`): one devices manager per running project; the module itself
  is the open project's manager. It loads the devices of the project, starts and stops them, and answers the value
  and status requests.
* `runtime/devices/device.js` wraps one driver in a state machine (`INIT` → connect → `IDLE`, polling at the device
  interval, reconnect with back-off, stale-read watchdog). It creates the driver by `data.type` (`DeviceEnum`).
* Drivers, one folder each: `s7`, `opcua`, `modbus` (TCP and RTU), `bacnet`, `httprequest` (WebAPI), `iothttp`,
  `mqtt`, `ethernetip`, `genericethernetip`, `omron-ethernetip`, `fuxaserver` (internal tags), `fuxaremote` (another
  bSCADA), `odbc`, `adsclient`, `gpio`, `webcam`, `melsec`, `redis`, `snmp`. Optional protocol libraries are
  installed as plugins (`runtime/plugins`, `npm-runtime-service.js`).
* `gatewayproxy` stands for a device read by a gateway: values come from the gateway hub, writes and browse go to
  it.
* `device-utils.js` (value scaling, DAQ decision) and `tag-permission.js` (read/write permission per tag).

To add a driver: create `runtime/devices/<name>/`, add the branch in `device.js` and the `DeviceEnum`, then the
client model and its property dialog.

### Live values

* `runtime/live/index.js`: the room `project:<id>` of each running project; a socket joins it when its user may open
  the project.
* `runtime/live/value-dispatcher.js`: sends each changed value only to the sockets that subscribed to the tag,
  grouped in a window (`liveValues.windowMs`), without the tags the user may not read.
* `runtime/live/presence.js`: who edits which view, shared between servers over PostgreSQL `NOTIFY fuxa_presence`.

### History (DAQ)

`runtime/storage/daqstorage.js` (a factory, like the devices) records the tag values in the backend chosen in
**Settings → DAQ storage**: `sqlite` (files in `_db`), `postgresql`, `influxdb`, `questdb` or `tdengine`. Writes go
through the batch queue `daq-queue.js`; `daq-connection.js` lets PostgreSQL use the project store's connection;
`calculator.js` computes the aggregations of the charts and reports. The SQL runners (`querySql`, `queryTables`,
the App DB, `prjstorage.queryAsReader`) take `{ params, timeoutMs }`; `sql-limits.js` binds them and stops a
query after the time limit (SQLite `interrupt`, PostgreSQL `statement_timeout`) with the error code `timeout`.

### Alarms, notifications, scripts, scheduler, jobs, recipes

| Manager | Folder | What it does |
|---|---|---|
| Alarms | `runtime/alarms` | Checks the alarm conditions of the tags that changed, keeps their status, history in the project store (`alarmstorage.js`). |
| Notificator | `runtime/notificator` | Sends e-mails (and webhooks) for alarms and events. |
| Scripts | `runtime/scripts` | Server scripts written in the editor: `msm.js` compiles each one as a module; runs them at an interval, on a schedule (`node-schedule`) or on request (`/api/runscript`, gauge events). |
| Scheduler | `runtime/scheduler` | Time programs that write tags; state in the project store (`schedulerstate`). |
| Jobs | `runtime/jobs` | Reports (PDF with `pdfmake`, sent by mail) and the clean-up of old files. A report chart item draws its definition as it is when the report runs: a Repeater data chart loads the line for the item's period (24 h for *none*) through `repeater-rows.js` and `report-chart-rows.js`, and the image comes from the chart plugin (chart.js 4 + chartjs-node-canvas 5, loaded by the plugin manager); notes for what could not be drawn go under the chart. |
| Recipes | `runtime/recipes` | Recipe types and instances, download to and upload from the devices. |

### Users and security

* `runtime/users`: users and roles, in the users store (SQLite `_appdata/users.fuxap.db`, or the tables of the
  PostgreSQL project store). `security-store.js` keeps the security settings with the users on PostgreSQL.
* `api/jwt-helper.js`: signs and checks the tokens (claim `us` = users store key). Check tokens only with
  `authJwt.decode` / `verifyToken`.
* `runtime/apikeys` (`_appdata/apikeys.fuxap.db`) and `api/apikeys/verify-api-or-token.js`: an API key in
  `x-api-key` or a token in `x-access-token`.
* `api/auth`: sign-in, refresh, sign-out, and OpenID Connect (`api/auth/oidc`).

### REST API

`api/index.js` builds the API: the rate limits, the authentication middleware (`verifyApiOrToken`), the group
check (`verifyGroups`), then one router per area:

| Router | Routes |
|---|---|
| `auth` | `/api/signin`, `/api/refresh`, `/api/signout`, OIDC |
| `projects` | `/api/project`, `/api/project/view/:id`, `/api/projectData`, `/api/project/revisions`, `/api/device`, `/api/upload` |
| `project-list` | `/api/projects` (list, create, rename, delete, open, permission) |
| `project-storage` | `/api/project-storage` (state, test, switch) |
| `command` | `/api/getTagValue`, `/api/setTagValue`, `/api/download`, `/api/remote/*` |
| `daq` | `/api/daq`, `/api/daq/sql/*`, `/api/daq/url/repeater`, `/api/daq/repeater/rows` (the rows of a saved line for a chart: period and item bound, `reportMaxRows` / `reportTimeoutSec`) |
| `alarms` | `/api/alarms`, `/api/alarmsHistory`, `/api/alarmack`, `/api/alarmsClear` |
| `scripts`, `scheduler`, `recipes` | `/api/runscript`, `/api/runSysFunction`, `/api/scheduler`, `/api/recipes/*` |
| `users`, `apikeys` | `/api/users`, `/api/roles`, `/api/apikeys` |
| `resources`, `plugins`, `diagnose` | `/api/resources/*`, `/api/plugins`, `/api/logs`, `/api/sendmail` (`generateImage` with `notes=1` answers `{ image, notes }` for the report editor preview) |
| `gateways`, `live`, `ha`, `scale`, `server-settings` | `/api/gateways`, `/api/live/connections`, `/api/runtimes`, `/api/ha/*`, `/api/scale/*`, `/api/server-settings` |

The alarms, scripts and scheduler routers take `?project=<name>` (`api/project-managers.js`). On a scaled-mode
worker the API answers 503 except the health and scale routes.

### Several servers

* **High availability** (`runtime/ha`): a lease in the PostgreSQL store decides the active server. See
  [High availability](HowTo-High-Availability.md).
* **Scaled mode** (`runtime/scale`): front servers and workers, values and commands over Redis Streams
  (`bus.js`), shards of devices with leases (`control.js`, `shards.js`, `coordinator.js`). Only
  `runtime/scale/index.js` and `settings.js` load when it is off. See [Scaling out](HowTo-Scaling.md).
* **Gateways**: `gateway/agent.js` runs on the gateway (reads its devices, backfill, plugins) and connects to the
  hub `runtime/gateway/hub.js` at `<basePath>/gateway`; messages in `runtime/gateway/protocol.js`. See
  [Gateways](HowTo-Gateway.md).

### Files of a server

| Path | Content |
|---|---|
| `_appdata/settings.js`, `mysettings.json` | Settings, and the settings saved from the editor. |
| `_appdata/*.fuxap.db` | Users (SQLite store), API keys, and other local stores. |
| `_db/` | SQLite project store and SQLite DAQ files. |
| `_images/`, `_appdata/_upload_files/`, `_widgets/` | Uploaded images, files and widgets. |
| `_logs/`, `_reports/`, `_webcam_snapshots/`, `_pkg/` | Logs, PDF reports, snapshots, installed plugins. |

### Server tests

Mocha tests in `server/test`, one folder per area. Modules are loaded with dependency maps (a `Module._load` hook or
proxyquire style) so a test replaces what it doesn't test; helpers in `test/helpers` (a live runtime with sockets,
in-memory lease, bus and control store, a scaled-mode cluster in one process). PostgreSQL and Redis tests run when
`FUXA_TEST_PG` / `FUXA_TEST_REDIS` are set. See [CONTRIBUTING](https://github.com/bogdanvaduva/bSCADA/blob/master/CONTRIBUTING.md).

## Names that stay "fuxa"

The product is called bSCADA, but the technical names keep the old one: existing installations, projects and
integrations depend on them (spec 025, ADR-001). Texts that people read say bSCADA; these names don't change:

| Kind | Names |
|---|---|
| Storage files | `_db/project.fuxap.db`, `users.fuxap.db`, `alarms.fuxap.db`, `.fuxap` project files |
| PostgreSQL | tables `fuxa_ha_lease`, `fuxa_nodes`, `fuxa_shard_*`; NOTIFY channels `fuxa_project`, `fuxa_presence`; `fuxa_element_visibility`, `fuxa_element_visible`, role `fuxa_reader` |
| Configuration | environment variables `FUXA_*` (`FUXA_ROLE`, `FUXA_GATEWAY_*`, `FUXA_TEST_*`), Redis key prefix `fuxa` |
| HTTP | cookies `fuxa_refresh`, `fuxa_oidc_state`; header `x-fuxa-unauthorized` |
| Project values | device types `FuxaServer`, `FuxaRemote` (shown as "bSCADA server" / "Remote bSCADA server" through `deviceTypeLabel`), the built-in device `FUXA` / "FUXA Server", the Repeater entries `FUXA Project DB` / `FUXA App DB` |
| APIs | `window.fuxaScriptAPI`, Node-RED nodes `fuxa-*` and `node-red-contrib-fuxa`, `functionGlobalContext.fuxa`, `fuxaBundle` of plugin bundles |
| Headless | data folder `fuxa-headless-data`, artifact names `fuxa-headless-*` |
| Code | file, folder, class and selector names (`fuxa.js`, `fuxa-view`, `FuxaViewComponent`, ...) |

In the examples of the docs, the names a reader picks for a new installation say bscada: the compose service and
image tag, Docker volumes and folders, systemd units, install folders, the base path, load-balancer backends and
cookies, OIDC realm, host, client and groups. The PostgreSQL database, user and schema of the examples stay
`fuxa` (the defaults of `settings.default.js` and of the test databases), and so does the example reader role
`fuxa_daq_reader` next to `fuxa_reader`. The images keep their file names (`images/fuxa-*.gif`), and the page
`HowTo-Remote-FUXA.md` keeps its address.

The client and server npm packages are named `bscada` / `bscada-server`. The desktop app is `bscada` too (spec 026,
ADR-003): `appId` `com.bogdanvaduva.bscada`, profile folder `<appData>/bSCADA` (`bscada` with `electron .`) and config
folder `<appData>/bscada-app`; `app/electron/migrate-profile.js` copies the folders of the FUXA-named app (`FUXA` /
`fuxa`, `fuxa-app`) once, at the first start, before `main.js` uses them, and never changes the old ones. The repository is `bogdanvaduva/bSCADA` and the docs site
`bogdanvaduva.github.io/bSCADA` (spec 026; old links redirect). The full list is in
[the data model of spec 025](https://github.com/bogdanvaduva/bSCADA/blob/master/docs/specs/025-rebrand-bscada/data-model.md);
`client/test/brand.test.cjs` checks that these names are still there and that the old name is used neither as a name nor in an address.

## Client

The client is an Angular 18 application (NgModule based, Angular Material, `@ngx-translate`) in `client/`. It is
both the **editor** and the **runtime** that shows the views. `npm run build` writes it to `client/dist`, which is
committed and served by the server.

### Start

* `src/main.ts` bootstraps `AppModule` (`app.module.ts`), which declares the components and provides the services,
  the HTTP interceptors (`_helpers/auth-interceptor.ts`: the token `x-access-token` on every request, sign-out and
  project reload on 401; `tag-unauthorized-interceptor.ts`: tells the user about denied tags) and the translations (`assets/i18n/*.json`).
* `AppComponent` holds the header, the side navigation and the router outlet, and starts app-wide services
  (project, settings, translations, heartbeat, socket, dialog dragging).
* `src/environments/` chooses the mode (`type`: server, demo or client) and the API endpoint.

### Routes

| Route | Component | Guard |
|---|---|---|
| `''`, `home`, `home/:viewName` | `HomeComponent`: the runtime views | none (the server decides what the user sees) |
| `view`, `ar` | A single view, the AR view | none |
| `editor` | `EditorComponent`: the view editor | `AuthGuard` |
| `device` | `DeviceComponent`: devices and tags | `AuthGuard` |
| `alarms`, `messages`, `notifications`, `scripts`, `recipes`, `reports`, `language`, `users`, `userRoles`, `apikeys`, `plugins`, `logs`, `events`, `mapsLocations`, `arMarkers`, `flows`, `lab` | The setup lists | `AuthGuard` |

### Folders

| Folder | Content |
|---|---|
| `_models/` | The shared types: `hmi.ts` (views, gauges, variables), `device.ts` (devices, tags, `DeviceType`), `alarm.ts`, `script.ts`, `settings.ts`, `project.ts`, ... |
| `_services/` | Services (below). `rcgi/`: the storage behind the project service. |
| `_helpers/` | Utilities: `endpointapi.ts` (server URL), `runtime-project.ts` (`?project=`), `tag-live-value.ts`, `scale-settings.ts` and `server-settings.ts` (same limits as the server), `dialog-drag.ts`, `control-sizing.ts` and `view-sizing-layout.ts` (controls sized in percent), `report-rows.ts` (rows of a Repeater line → chart / graph data, CSV), ... |
| `editor/` | The editor: `EditorComponent`, the settings dialog (`app-settings`), layout, view properties, chart and graph setup (`report-source`: their **Use Repeater data…** dialog), the Setup panel. |
| `gauges/` | Everything that can be placed in a view: `controls/` (value, button, switch, input, select, chart, graph, table, iframe, video, image, scheduler, recipe, slider, pipe, panel, repeater, bag, progress, semaphore), `shapes/` (SVG shapes and process-engineering symbols), `gauge-property/` (their property dialogs), `gauges.component.ts` (`GaugesManager`). The Panel embeds another view and fills its template parameters (`_helpers/template-params.ts`, spec 030). |
| `fuxa-view/`, `home/`, `view/`, `cards-view/`, `sidenav/`, `header/` | The runtime: a view, the home page with the layout and navigation, cards. |
| `device/`, `device-adapter/` | Device list, device and tag property dialogs, browsing. |
| `alarms/`, `notifications/`, `scripts/`, `recipes/`, `reports/`, `users/`, `apikeys/`, `plugins/`, `language/`, `maps/`, `ar/`, `logs-view/`, `integrations/` | One feature each: list, property dialogs, runtime parts. |
| `gui-helpers/` | Shared dialogs and widgets (confirm, edit name, projects dialog, ...). |
| `src/assets/lib/svgeditor` | The SVG editor library (svg-edit based) used by the editor through globals (`declare var`). |

### Services

| Service | Role |
|---|---|
| `ProjectService` | Loads the project from the server, keeps it in memory and saves each change (`setView`, `setDevice`, ... through `/api/projectData` with the item revision; a 409 asks to reload). Lazy loading of views. Project list, open, rename. |
| `RcgiService` (`_services/rcgi`) | Picks the storage: `ResWebApiService` (the server REST API), `ResDemoService` (demo, no server) or `ResClientService` (client mode). |
| `HmiService` | The socket.io connection (token in the handshake, `vb=1` for batched values, `?project=`), the variables of the project and their values (`onVariableChanged`), the device, DAQ, alarm, script, scheduler and recipe events, presence. Writes go through `putSignalValue`. |
| `AuthService`, `UserService` | Sign-in, token, current user and its permissions; users and roles. |
| `SettingsService`, `ScaleSettingsService`, `ServerSettingsService` | The server settings dialogs. |
| `ScriptService`, `CommandService`, `ReportsService`, `RecipeService`, `ResourcesService`, `PluginService`, `DiagnoseService` | Wrappers of the REST routes of the same name. |
| `ReportDataService` | The rows of the Repeater line of a chart or graph with a `source` (`_models/report-source.ts`): `POST /api/daq/repeater/rows` for DB and server URL lines, the browser for other URL lines. The chart (`chart-uplot`) and the graphs (`graph-base`) load them for the period of their toolbar. The report editor previews its chart items with the same rows (`/api/resources/generateImage` with `notes=1`). |
| `LanguageService`, `ThemeService`, `ToastNotifierService`, `HeartbeatService`, `DialogDragService` | Texts and translations, theme, messages, connection heartbeat, moving dialogs. |

### How a view shows live values

1. `HomeComponent` gets the project from `ProjectService` and shows the layout and the start view.
2. `FuxaViewComponent.loadHmi(view)` puts the SVG of the view in the page, asks the server which elements to hide
   (`/api/project/view/:id/visibility`), and for each gauge calls `GaugesManager.bindGauge`.
3. The gauges subscribe to their tags (`device-tags-subscribe`); the server sends the values on the socket.
4. `HmiService` updates the variable and emits `onVariableChanged`; `GaugesManager.processValue` calls the static
   `processValue` of the gauge's component (for example `HtmlChartComponent`, `SliderComponent`), which changes the
   SVG or HTML element.
5. A user action (button, input, switch) runs the gauge events: write a tag (`putSignalValue` → socket
   `device-values`), open a view or a card, run a script.

**Controls sized in percent** (spec 027, `docs/specs/027-percentage-sizing`). A control's `GaugeSettings.sizing`
(`width`, `height`, `left`, `top`: `{ unit: 'px' | '%', value, min?, max? }`) is resolved at runtime by
`_helpers/view-sizing-layout.ts` (`ViewSizingLayout`), which `FuxaViewComponent` starts after `loadWatch` when the view
has such controls and stops when the view changes or is destroyed. The reference area is the element that holds the
view (home `#container`, the panel, card or dialog body); with zoom auto-resize or a Panel with scale mode
contain/stretch (`scaledByParent`) it is the designed size. The pass writes the pixels into the control's `rect` and
`foreignObject`, sizes the view's SVG to its content, calls `resize(height, width)` of the controls that draw at a
size (chart, graph), and runs again on a `ResizeObserver` change of the area, once per frame. The rules (which types,
ranges, resolution, the editor's pixel → percent sync) are pure functions in `_helpers/control-sizing.ts`; the geometry
of a control group (`controlGeometry`, `applyRect`) is shared with the editor. The runtime page (`.work-home`) has no
minimum width.

### How the editor saves

`EditorComponent` wraps the SVG editor. Adding or changing an element creates or updates its `GaugeSettings` in the
view (`hmi.ts`); the property dialogs in `gauge-property/` and `controls/*/…-property` edit them. Saving calls
`ProjectService.setView` (and `setDevice`, ... for the other items); the server stores the item and other editors
see who edits what (presence) and get a conflict on an outdated save.

The **Size** panel under Transform (`editor/control-sizing/`, spec 027) edits `GaugeSettings.sizing` of the selected
control. On the canvas the SVG pixels are the truth: `getContent()` (every save and view switch) first runs
`syncSizingFromCanvas()`, so a mouse resize, move or undo updates the percentages; `applySizingToCanvas()` writes the
pixels from the percentages when a view is loaded or its size changes. Copy/paste copies `sizing`.

### Client tests and build

* `client/test/*.test.cjs` run with `node --test`; some start Chromium with Playwright.
* `npx eslint <files>` lints; `npm run build` builds (JIT by default, so template errors show only when the app is
  loaded; the production configuration is AOT).
* Rebuild and commit `client/dist` in a separate "Build" commit when the client changes.
