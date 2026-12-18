## Welcome to bSCADA

bSCADA is a powerful **web-based** platform to rapidly build and deploy scalable SCADA, HMI, Dashboard and IIoT systems. It is an open-source fork of [FUXA](https://github.com/frangoteam/FUXA) by frangoteam, extended with enterprise features while keeping the same editor, runtime and project format.

!!! warning "Status: beta"
    bSCADA is under active development. The fork-specific features (multi-project storage, gateways, role permissions, live multi-instance updates, and more) are still settling: configuration, behavior and storage formats may change between versions, and not every edge case is covered yet. Test before using it to control production processes, and keep backups of your projects and databases.

## Where to start

Read the documentation in the order you build a SCADA:

1. **Understand it.** [What each component does](Components.md): every part, whether you need it, what it needs and
   what happens when it fails.
2. **Install it.** [Installing and Running](Installing-and-Running.md).
3. **Build a first project.** [First project](Getting-Started.md): sign in, connect a device, draw a view, record a
   trend, add an alarm, add an operator.
4. **Add the SCADA features.** [Using the SCADA features](Using-bSCADA.md): gateways, several projects, editing
   together, a second server.
5. **Put it into production.** [Setup scenarios](Setup-Scenarios.md): a service or Docker, HTTPS, PostgreSQL, single
   sign-on, sites without internet, backups and updates.
6. **Build the rest of the project.** The **HowTo** pages, in the order of the work: [the editor](Editor.md),
   [devices](HowTo-Devices-and-Tags.md), [views](HowTo-Views.md), [alarms](HowTo-setup-Alarms.md),
   [scripts](HowTo-configure-Script.md), [settings](Settings.md).

## Known limitations

The items below are removed one by one as fixes land in later releases. Until then, plan around them:

- **Custom visibility *functions* need PostgreSQL.** SQLite has no SQL functions: there only the default contract (`fuxa_element_visible`) and bindings to views or tables of rule rows are evaluated; a binding to a function name is ignored there and the static Hide setting applies. Write the rule as a view to use it on both stores. See [Settings](Settings.md#element-visibility-by-database-function-or-view).
- **Plugins installed outside Settings → Plugins are not shared.** A package installed with the plugins command (`npm run plugins`) or with `npm` by hand isn't recorded in the project store, so other servers don't get it. The main server sends a gateway only the drivers of its devices: list other packages a gateway needs in its `gateway.plugins`. See [Settings](Settings.md#plugins-and-the-project-store) and [Plugins on a gateway](HowTo-Gateway.md#plugins-on-a-gateway).
- **Offline plugin bundles are per platform.** A bundle built with `npm run plugins -- pack` runs only on the same operating system, CPU architecture and Node.js major version, and is refused elsewhere: build one per gateway platform. A plugin whose dependencies need two versions of the same package can't be bundled; use a registry mirror for it. The plugins command (`npm run plugins`) doesn't coordinate with a running bSCADA: stop bSCADA before you install or remove with it. See [Sites without internet access](HowTo-Gateway.md#sites-without-internet-access).
- **Gateway backfill is bounded.** Samples buffered while a gateway is disconnected (default 10000, persisted locally) drop the oldest beyond the bound. The main-server-only script system functions (`$setView`, alarms, `$getHistoricalTags`, …) are unavailable on a gateway. See [Gateways](HowTo-Gateway.md).
- **Editing together across servers needs the same version everywhere.** Each server shows the engineers editing on every server of the PostgreSQL store only if all of them run this version: a server of an older version neither shows the others nor reports its own. The editors of a server that crashes or loses the store stay visible for up to 30 seconds. A server of an older version also does not take the shared save lock, so its saves and the others' of the same item at the same moment can both be accepted. See [Editing together](HowTo-Editing-Together.md).
- **One server is sized for about 30 000 tags.** The stage 1 benchmark (30 000 tags, 3 000 changes per second, 50 views of 1 000 tags) passes on a laptop with the value delay p95 under 200 ms; projects well beyond that need the scaled mode. Measure your own server with `npm run loadtest`. See [Scaling benchmarks](Scaling-Benchmarks.md).
- **The scaled mode is not yet measured under load on several machines.** Its parts are tested (in memory and with real Redis and PostgreSQL), but the targets of spec 021 for 100 000 tags (reconnection time, failover under load, throughput with a second worker) have not been measured on a real cluster yet; measure your installation before relying on it. It runs only the open project (not `runtimeProjects`). On a front server the driver object of `$getDevice` is not available in scripts (the scripts run on the project worker). A gateway's backfill is acknowledged when the front has received it, not when the worker has recorded it. See [Scaling out](HowTo-Scaling.md).
- **Percent sizes are for page controls only, without automatic rearranging.** Only the Repeater, Table, Chart, Graph, Iframe, Image, Video, Scheduler, Recipe and Panel can be sized in percent of the screen; shapes, texts, pipes, buttons, inputs, selects, switches and sliders keep their pixels, and a rotated or skewed control can't be sized in percent. Controls are not stacked or moved on a narrow screen (no breakpoints): put them under each other yourself or use a separate view for phones. The editor shows the view at its designed size; check the phone layout in the browser's device mode. See [Views and controls](HowTo-Views.md#7-fit-phones-and-tablets-sizes-in-percent).
- **Dialogs move but don't remember where, and can't be resized.** Every dialog can be dragged by its title or top bar (see [Moving dialogs](Editor.md#moving-dialogs)), but it opens at its usual place again next time, and its size is fixed by the dialog.
- **Server settings from the editor need a restart, and some stay in `settings.js`.** **Settings → Server**, **Single sign-on** and **Availability** save the settings of the server the editor is connected to, used from its next start, which bSCADA doesn't do by itself. The port, host, base path, HTTPS, folders, request size, reverse proxies and the gateway role are set only in `settings.js` or the environment. Only the Settings and Layout settings dialogs are checked for small screens; other editor dialogs may still need a wide window. See [Settings › From the editor](Settings.md#from-the-editor).
- **Scaling settings from the editor are per server and need a restart.** **Settings → Scaling** saves the settings of the server the editor is connected to; the values that must match (Redis, key prefix, timing, stream lengths) are set on each server, and a worker, which serves no editor, is set in its `settings.js` or with the environment. Everything except the live-value window applies at the next restart of the server, which bSCADA doesn't do by itself. See [Scaling out › From the editor](HowTo-Scaling.md#from-the-editor).
- **Technical names still say fuxa.** The product is called bSCADA, but the built-in device is still named `FUXA` ("FUXA Server"), the environment variables are `FUXA_*`, the data files, PostgreSQL tables and channels, cookies, Node-RED node types and the Repeater entries **FUXA Project DB** / **FUXA App DB** keep their names, so existing installations and projects work unchanged. This is by design: see [Names that stay "fuxa"](Code-Architecture.md#names-that-stay-fuxa).
- **Some data stays on each server.** With several servers on one PostgreSQL store (high availability, scaled mode), the project, the users and the security settings are shared, but the API keys (`_appdata/apikeys.fuxap.db`), the uploaded images and files (`_images`, `_appdata/_upload_files`) and the server settings are kept by each server: copy them or use a shared folder, and put the history on one shared DAQ database. See [High availability › Copy what is not in the project store](HowTo-High-Availability.md#4-copy-what-is-not-in-the-project-store).
- **Recipes and reports run only for the open project.** The other projects of `runtimeProjects` run their devices, history, alarms, notifications, scripts and schedulers, but not recipes or reports, and the editor with live values works only on the open project. See [Several projects running](HowTo-Project-Runtimes.md#what-runs-in-each-project).
- **Charts from Repeater data are on-screen reports of the open project.** A chart or graph fed by a Repeater data line draws the rows of the open project's line (also in a view opened with `?project=`); one load returns at most **Rows per load** rows (10 000 by default) and is stopped after **Time per load** (15 s), so group and sum in the query rather than drawing raw samples. A definition draws either tags or Repeater rows, not both. A build before this version shows such a chart empty. See [Charts and graphs from Repeater data](HowTo-Repeater.md#6-charts-and-graphs-from-repeater-data-reports).
- **In a PDF report, charts need the plugin and there are no bar graphs.** A report's chart item draws a Line charts definition, Repeater data included, for the report's period; it is offered only with the **Chart image for Report** plugin installed, and an outdated one prints a note in the PDF until it is updated from the Plugins page. A report has no bar or pie graph item, and reports run only for the open project (see above). See [Repeater data in a PDF report](HowTo-Chart-Control.md#repeater-data-in-a-pdf-report).
- **A Panel with parameters is one embedded view per instance.** The Panel control (spec 030) fills a content view's names with tags of any device, fixed values or item fields, but each instance loads the whole content view: a view with hundreds of instances is heavy, prefer a Repeater when one design is repeated per data item. A text bound to a tag parameter shows the tag entry (bind `@p1.value` for the value), and a Panel without a view draws nothing. The parameters a view declares are a design-time help, not a runtime check; the template library is simply the list of views that declare parameters (no separate store). See [Templates](HowTo-Templates.md#31-panel-with-parameters).
- **Multi-server features have less field history.** High availability, gateways and multi-instance PostgreSQL deployments are comparatively new and still accumulating operational experience — pilot them outside critical paths first.
- **Updates are from source, between tagged releases.** The current code is a development snapshot ahead of the last tagged release and there is no automatic updater: pin the exact commit you run (the version `<major.minor.patch>-<n>` gives its commit count when the server runs from a full git checkout; Docker images and shallow clones show the number written in `package.json` at the last client build), back up the project store and `_appdata/settings` before updating, and restart the server after updating server code (a new client bundle is served immediately, server code is not).
- **Check your views after an upgrade.** Run the client tests with Chromium installed (`npx playwright install chromium`, see `client/test/README.md`) — without a browser binary the widget tests cannot run at all — and after updating, open the editor and the runtime views and verify the controls you rely on.
- **The newest editor dialogs have seen less use.** The editor parts of the most recent features (Repeater `@field` destinations, DB-fed navigation, the Repeater **Load on the server** option, the API-key **Bound gateway** field, the gateways panel in **Settings → Plugins** and the gateway error shown on a device's status) are newer than the classic dialogs; if one misbehaves, reload the editor as a workaround and report it. The device-status error is matched by gateway and device id: when one gateway reads devices with the same id in two projects, both show the error of either.

![](images/fuxa-editor.png)

With bSCADA you can create modern process visualizations with individual designs for your machines and real-time data display, as well as control instruments of automated industrial plants. A Node.js runtime serves the editor and the client visualizations to any web browser.

## Why bSCADA

FUXA works very well for one person at one editor. bSCADA exists to make it work for many: many users, many projects, many servers, one shared store. The reason is less technical than it looks:

> “Moving from something that works for one to something that works for many is less a change of tools than a change of heart: it asks us to loosen our grip on what we made, trust others to carry it, and believe that what we build together can outlast what we guard alone.”

## What bSCADA adds

bSCADA is compatible with FUXA projects and adds:

- **Single sign-on (OIDC)** - delegate the login to Keycloak, Microsoft Entra ID, Okta, Auth0, Authentik, Google, ... with group mapping and auto-provisioning. See [Single sign-on (OIDC)](oidc-security.md).
- **PostgreSQL project storage** - keep the whole project, including users and roles, in PostgreSQL with schema support, live switching, a backup when migrating and multi-instance `NOTIFY`. See [Project storage migration](storage-migration.md) and [Project storage schema](storage-schema.md).
- **Gateways** - backend-only bSCADA instances that read the plant devices assigned to them in the project and forward the values to the main server; writes go back the same way, with offline backfill into DAQ, on-gateway scale scripts and per-gateway API keys. The gateway opens the connection, so the plant network needs no open inbound port. See [Gateways](HowTo-Gateway.md) and [Architecture and roadmap](Architecture.md).
- **Remote bSCADA servers** - scale horizontally: a central bSCADA mirrors the tags of many edge servers. See [Remote bSCADA servers](HowTo-Remote-FUXA.md).
- **Repeater control** - repeat a template view once per item from a URL (JSON/CSV), a DAQ SQL query or the bSCADA App/Project DB, with live tag values and a flexible layout. See [Repeater](HowTo-Repeater.md).
- **Template parameters for a view** - a view declares its interface (parameters with a default value and a required flag) and a Panel instance fills each `@name` with a tag of any device, a fixed value or a Repeater item field; the template library inserts one with its interface already configured. FUXA has the Panel and the Repeater; bSCADA adds the named parameters, the declared interface and the library. See [Templates](HowTo-Templates.md#31-panel-with-parameters).
- **Views that fit phones** - size a Repeater, Table, Chart, Panel and the other page controls in percent of the screen; they follow the window and the phone's orientation. See [Views and controls](HowTo-Views.md#7-fit-phones-and-tablets-sizes-in-percent).
- **Node-RED integration** - bundled, with bSCADA nodes for tags, alarms, views, scripts and events. See [Node-RED](HowTo-Node-Red.md).
- **Recipes, widgets and AR mode** - ready-made building blocks for production. See [Recipes](HowTo-Recipes.md), [Widgets](HowTo-Widgets.md) and [AR mode](ar-mode.md).

## User Interface

bSCADA is composed of two views: the **editor** to design the project and the **view** to show the result of your visualization project to end users.

The editor includes a persistent Setup rail on the left for quick access to Views, Connections, Scripts, Settings and other project areas.

![](images/demo1.gif)

![](images/demo2.gif)

![](images/fuxa-home.png)

## Communication Protocols

The platform includes connectors to achieve direct communication with Siemens PLCs and OPC UA data sources:

- A client for OPC UA connectivity.
- S7 Protocol to communicate over Ethernet with Siemens CPU 200, 300, 400, 1200 and 1500.
- Modbus RTU/TCP, BACnet IP, MQTT, Ethernet/IP (Allen Bradley), WebAPI, ODBC, ADS (Beckhoff), MELSEC (Mitsubishi), Redis, SNMP (v1/v2c/v3 with traps), GPIO (Raspberry), WebCam and other bSCADA servers (FuxaRemote).

## Cross-Platform Full-Stack

bSCADA runs on Windows, Linux and macOS. The backend is developed with Node.js; the user interface is a scalable HTML5 web frontend developed with web technologies (HTML5, CSS, JavaScript, Angular, SVG), compatible with all recent browsers.

bSCADA requires no runtime licences: build as many HMI projects as you need, at any size, without licensing the runtime environment.
