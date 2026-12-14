## Welcome to FUXA-B

FUXA-B is a powerful **web-based** platform to rapidly build and deploy scalable SCADA, HMI, Dashboard and IIoT systems. It is an open-source fork of [FUXA](https://github.com/frangoteam/FUXA) by frangoteam, extended with enterprise features while keeping the same editor, runtime and project format.

!!! warning "Status: beta"
    FUXA-B is under active development. The fork-specific features (multi-project storage, gateways, role permissions, live multi-instance updates, and more) are still settling: configuration, behavior and storage formats may change between versions, and not every edge case is covered yet. Test before using it to control production processes, and keep backups of your projects and databases.

## Known limitations

The items below are removed one by one as fixes land in later releases. Until then, plan around them:

- **URL-fed navigation items are filtered in the browser only.** The rows of a DB line that feeds the side menu are filtered per user on the server, but a URL line is fetched by the browser from its URL, so whoever can open the URL reads all its rows. Protect the URL itself, or use a DB line. See [Repeater](HowTo-Repeater.md).
- **Custom visibility *functions* need PostgreSQL.** SQLite has no SQL functions: there only the default contract (`fuxa_element_visible`) and bindings to views or tables of rule rows are evaluated; a binding to a function name is ignored there and the static Hide setting applies. Write the rule as a view to use it on both stores. SQLite has no query time limit, so a slow visibility view slows down opening the view. See [Settings](Settings.md#element-visibility-by-database-function-or-view).
- **Plugins follow the project store, not gateways or hand installs.** Servers install the plugins recorded in the project store at start and on a storage switch, and the first start with missing plugins waits for those installs (up to the time limit per plugin). Gateways have no project store, so their plugins are still installed by hand. A package installed with `npm` outside **Settings → Plugins** isn't recorded. Running servers install a plugin recorded by another server only at their next start. See [Settings](Settings.md#plugins-and-the-project-store).
- **Gateway backfill is bounded.** Samples buffered while a gateway is disconnected (default 10000, persisted locally) drop the oldest beyond the bound. A sample resent after a dropped link is stored once, except when the main server restarts or fails over before it confirms the chunk; then DAQ can store it twice. The main-server-only script system functions (`$setView`, alarms, `$getHistoricalTags`, …) are unavailable on a gateway. See [Gateways](HowTo-Gateway.md).
- **Editing together across servers needs the same version everywhere.** Each server shows the engineers editing on every server of the PostgreSQL store only if all of them run this version: a server of an older version neither shows the others nor reports its own. The editors of a server that crashes or loses the store stay visible for up to 30 seconds. A server of an older version also does not take the shared save lock, so its saves and the others' of the same item at the same moment can both be accepted. See [Editing together](HowTo-Editing-Together.md).
- **Multi-server features have less field history.** High availability, gateways and multi-instance PostgreSQL deployments are comparatively new and still accumulating operational experience — pilot them outside critical paths first.
- **Updates are from source, between tagged releases.** The current code is a development snapshot ahead of the last tagged release and there is no automatic updater: pin the exact commit you run (the version `<major.minor.patch>-<n>` gives its commit count when the server runs from a full git checkout; Docker images and shallow clones show the number written in `package.json` at the last client build), back up the project store and `_appdata/settings` before updating, and restart the server after updating server code (a new client bundle is served immediately, server code is not).
- **Check your views after an upgrade.** Run the client tests with Chromium installed (`npx playwright install chromium`, see `client/test/README.md`) — without a browser binary the widget tests cannot run at all — and after updating, open the editor and the runtime views and verify the controls you rely on.
- **The newest editor dialogs have seen less use.** The editor parts of the most recent features (Repeater `@field` destinations, DB-fed navigation, the API-key **Bound gateway** field) are newer than the classic dialogs; if one misbehaves, reload the editor as a workaround and report it.

![](images/fuxa-editor.png)

With FUXA-B you can create modern process visualizations with individual designs for your machines and real-time data display, as well as control instruments of automated industrial plants. A Node.js runtime serves the editor and the client visualizations to any web browser.

## What FUXA-B adds

FUXA-B is compatible with FUXA projects and adds:

- **Single sign-on (OIDC)** - delegate the login to Keycloak, Microsoft Entra ID, Okta, Auth0, Authentik, Google, ... with group mapping and auto-provisioning. See [Single sign-on (OIDC)](oidc-security.md).
- **PostgreSQL project storage** - keep the whole project, including users and roles, in PostgreSQL with schema support, live switching, a backup when migrating and multi-instance `NOTIFY`. See [Project storage migration](storage-migration.md) and [Project storage schema](storage-schema.md).
- **Gateways** - backend-only FUXA-B instances that read the plant devices assigned to them in the project and forward the values to the main server; writes go back the same way, with offline backfill into DAQ, on-gateway scale scripts and per-gateway API keys. The gateway opens the connection, so the plant network needs no open inbound port. See [Gateways](HowTo-Gateway.md) and [Architecture and roadmap](Architecture.md).
- **Remote FUXA servers** - scale horizontally: a central FUXA-B mirrors the tags of many edge servers. See [Remote FUXA servers](HowTo-Remote-FUXA.md).
- **Repeater control** - repeat a template view once per item from a URL (JSON/CSV), a DAQ SQL query or the FUXA App/Project DB, with live tag values and a flexible layout. See [Repeater](HowTo-Repeater.md).
- **Node-RED integration** - bundled, with FUXA nodes for tags, alarms, views, scripts and events. See [Node-RED](HowTo-Node-Red.md).
- **Recipes, widgets and AR mode** - ready-made building blocks for production. See [Recipes](HowTo-Recipes.md), [Widgets](HowTo-Widgets.md) and [AR mode](ar-mode.md).

## User Interface

FUXA-B is composed of two views: the **editor** to design the project and the **view** to show the result of your visualization project to end users.

The editor includes a persistent Setup rail on the left for quick access to Views, Connections, Scripts, Settings and other project areas.

![](images/demo1.gif)

![](images/demo2.gif)

![](images/fuxa-home.png)

## Communication Protocols

The platform includes connectors to achieve direct communication with Siemens PLCs and OPC UA data sources:

- A client for OPC UA connectivity.
- S7 Protocol to communicate over Ethernet with Siemens CPU 200, 300, 400, 1200 and 1500.
- Modbus RTU/TCP, BACnet IP, MQTT, Ethernet/IP (Allen Bradley), WebAPI, ODBC, ADS (Beckhoff), MELSEC (Mitsubishi), Redis, SNMP (v1/v2c/v3 with traps), GPIO (Raspberry), WebCam and other FUXA servers (FuxaRemote).

## Cross-Platform Full-Stack

FUXA-B runs on Windows, Linux and macOS. The backend is developed with Node.js; the user interface is a scalable HTML5 web frontend developed with web technologies (HTML5, CSS, JavaScript, Angular, SVG), compatible with all recent browsers.

FUXA-B requires no runtime licences: build as many HMI projects as you need, at any size, without licensing the runtime environment.

## Get started

- [Installing and Running](Installing-and-Running.md)
- [Devices and Tags](HowTo-Devices-and-Tags.md)
- [Templates](HowTo-Templates.md)
- [Settings](Settings.md)
- [Architecture and roadmap](Architecture.md)
- [Tips and Tricks](Tips-and-Tricks.md)
