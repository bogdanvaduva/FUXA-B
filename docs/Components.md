# What each component does

This page is for the people who decide what to install: the automation engineer, the integrator, plant IT. It answers
the questions you have before a setup, part by part:

* **What job does it do in the plant?**
* **Do I need it?** When you do, and when you don't, so you don't run parts you have no use for.
* **What does it need?** Other parts, a database, open ports, a person to look after it.
* **What happens when it fails?** What the operators see, and what is lost.

Where two parts overlap (a gateway or a second bSCADA, a script or Node-RED, high availability or scaled mode), the
page says which one to pick. The steps to set things up are in [Setup scenarios](Setup-Scenarios.md); how the source
code is built is in [Code architecture](Code-Architecture.md), not here.

## The example plant

Every part below is shown on the same plant, so you can see how the parts fit together:

> A water company runs **one treatment plant** and **12 pumping stations** in the villages around it. The treatment
> plant has a control room with two operator screens and a Siemens S7 PLC per process stage. Each pumping station has a
> small Modbus PLC behind a 4G router. Three engineers maintain the project; the company's IT wants every sign-in to go
> through its Microsoft accounts. The water authority wants a monthly report of the volumes pumped.

## The short version

| Part | What it gives you | You need it |
|---|---|---|
| [Server](#the-server) | Runs everything below | Always |
| [Editor](#the-editor) | Where engineers build the project | Always |
| [Views](#the-views) | The screens operators use | Always |
| [Connections and tags](#connections-and-tags) | The link to PLCs and other systems | Always |
| [History](#history) | Trends, history tables, data for reports | Almost always |
| [Alarms](#alarms-and-notifications) | Tells operators when something is wrong, and remembers it | Almost always |
| [Users and security](#users-and-security) | Who may see and change what | Always (on by default) |
| [Scripts](#scripts) | Logic the PLC doesn't do | When you have such logic |
| [Scheduler](#scheduler) | Things switched by the clock | When operators set times |
| [Recipes](#recipes) | Sets of set points loaded in one action | Batch or product changes |
| [Reports](#reports) | PDFs at a fixed period | When someone asks for paper |
| [Node-RED](#node-red) | Links to systems with no driver | For integrations |
| [Plugins](#plugins) | Drivers and packages installed while running | For some drivers |
| [Gateways](#gateways) | Read devices the server can't reach | Remote or closed networks |
| [Another bSCADA as a connection](#another-bscada-as-a-connection-fuxaremote) | Sites with their own HMI, seen centrally | Sites that must run alone |
| [Several projects on one server](#several-projects-on-one-server) | Separate projects, one machine | Several lines or customers |
| [PostgreSQL project store](#the-project-store-sqlite-or-postgresql) | One shared store for several servers | As soon as there are two servers |
| [High availability](#high-availability) | A second server that takes over | When downtime is not acceptable |
| [Scaled mode](#scaled-mode) | One project over many servers | Beyond about 30 000 tags |

**In the example plant:** everything down to Node-RED; plugins for the Modbus driver; gateways for the pumping
stations; PostgreSQL and high availability because the control room must not go dark; single sign-on. No scaled mode
(about 4 000 tags), no second project.

## The parts every installation has

### The server

**Its job.** One program that does all the work: it talks to the PLCs, keeps the project, records the history, checks
the alarms, runs the scripts, and serves the editor and the views to the browsers. There is nothing else to install on
the operator PCs: they only need a browser.

**Do you need it?** Always. A small plant needs nothing but this one server. Everything further down this page is
either inside it, or a second copy of it started in another role.

**What it needs.** A machine that is always on and can reach the PLCs (or the gateways, see below). Windows, Linux or
macOS; small plants run on a Raspberry Pi. It listens on port **1881**, open to the operator PCs: change it with
`--port`, the `PORT` environment variable or `uiPort` in the settings. To serve it below a sub-folder of a web site
(`https://example.com/bscada/`) give a base path (`--basePath`, `BASE_PATH` or `basePath`); see
[Installing and Running › Under a reverse proxy](Installing-and-Running.md#under-a-reverse-proxy).

It comes in four packages, all the same server ([Installing and Running](Installing-and-Running.md)):

| Package | What it is | Good for |
|---|---|---|
| Desktop app (Electron) | The server and a window on the views in one app, for Windows, macOS, Linux | A single PC that is both the server and the screen; trying bSCADA |
| Headless binary | The server in one executable file, no Node.js needed | Small devices and servers where nothing can be installed |
| Docker image `ghcr.io/bogdanvaduva/bscada` | The server with ODBC drivers and Node-RED, data in volumes | Servers, gateways, clusters |
| From source (`npm start` in `server`) | The server on a Node.js 22 you install | Servers you manage yourself, development |

**When it fails.** The views stop updating and the operators can't change anything; the PLCs keep running their
programs, because bSCADA supervises them, it doesn't control them cycle by cycle. History is not recorded while the
server is down. If that is not acceptable, see [High availability](#high-availability).

**In the example plant:** a Linux server in the treatment plant's server cabinet, next to the PLC network.

### The editor

**Its job.** The engineering tool, opened in a browser at `/editor`. The engineers add the connections and tags, draw
the screens, set the alarms, write the scripts, set up users. A change is live as soon as it is saved: there is no
"compile and download" step, and no restart.

**Do you need it?** Always, but only engineers use it. Operators never open it.

**What it needs.** A browser and an administrator account. Several engineers can work at the same time; when two
change the same screen, the second save is refused instead of silently overwriting the first
([Editing together](HowTo-Editing-Together.md)).

**Mind this.** Because changes go live at once, an engineer editing a screen on the production server changes what the
operators see while they work. For big changes, work on a copy of the project
([Working in the editor › Projects](Editor.md#projects)) and load it when it is ready.

**In the example plant:** the three engineers edit from their laptops in the office.

### The views

**Its job.** The screens the operators work with: process pictures with live values, buttons and set points, the alarm
list, trends. They are opened in a browser at the server's address. The menu and header come from the layout
([UI Layout](HowTo-UI-Layout.md)); a menu can also be built from a database table, one entry per site or machine
([Repeater](HowTo-Repeater.md)).

**Do you need it?** Always: it is what the project is for.

**What it needs.** Any recent browser, on a PC, a panel PC, a tablet or a phone. For a screen at the machine, the
desktop app or a kiosk browser shows the views full screen
([A panel PC at the machine](Setup-Scenarios.md#a-panel-pc-at-the-machine)).

**Mind this.** Out of the box, anyone who reaches the server's address sees the views without signing in: only the
editor asks for a password. That suits a closed control room. If the views have buttons that change the process and
the server is reachable from the office network, make operators sign in (see [Users and security](#users-and-security)).

**How the values reach the screen.** The browser keeps a WebSocket connection (socket.io) to the server. A view
receives only the tags it shows and the user may read, grouped every 100 ms by default (`liveValues.windowMs`);
writes go back the same way. Each browser receives only the values of the project it uses. A reverse proxy in front
of bSCADA must pass the WebSocket upgrade, or the views show no values.

**When the server is unreachable.** The view stays on screen but its values stop changing, and it reconnects by
itself when the server is back.

**In the example plant:** two control-room PCs with the views full screen, and the on-call technician's phone.

### Connections and tags

**Its job.** A **connection** is the link to one external system: a PLC, an OPC UA server, an MQTT broker, a database,
a web service. Its **tags** are the values you read from it and write to it: a level, a pump's run signal, a set
point. Everything else in bSCADA (screens, alarms, history, scripts) works with tags, so you can replace a PLC with
another brand by changing the connection, without redrawing the screens.

**What it can talk to.**

| You have | Use |
|---|---|
| Siemens S7-300/400/1200/1500 | S7 |
| Modbus devices (meters, small PLCs, drives) | Modbus RTU or TCP |
| Allen-Bradley, Omron | Ethernet/IP |
| Mitsubishi | MELSEC |
| Beckhoff | ADS |
| Building automation | BACnet |
| Anything with an OPC UA server (most modern PLCs, Kepware, ...) | OPC UA |
| IoT devices and brokers | MQTT, or HTTP pushes from the devices (IoTHTTP) |
| Network equipment (switches, UPS) | SNMP |
| A SQL database | ODBC |
| A REST service | WebAPI |
| Raspberry Pi inputs and outputs | GPIO |
| A Redis database | Redis |
| A camera | WebCam |
| Another bSCADA server | FuxaRemote (see [below](#another-bscada-as-a-connection-fuxaremote)) |
| Values that exist only in bSCADA (calculated, operator inputs) | Internal tags, or tags of the built-in `FUXA` device |

Something not in the list can be reached from a [script](#scripts) or from [Node-RED](#node-red).

**What it needs.** A network route from the server to the device (or from a [gateway](#gateways)). A connection is
read by exactly one place: the server itself, or the gateway named in its **Gateway** field. Modbus and OPC UA come as
[plugins](#plugins), installed from the editor. A connection is called *device* in the API and the code.

**When a device fails.** Its connection turns red and writes to it fail; the other connections are not affected.
Depending on the driver, its tags either keep the last value received (Modbus, for example, keeps it with its time)
or become empty (devices read through a gateway). So a frozen value on a screen can be an old one: show the connection
status next to important values, and put an alarm on it. The built-in `FUXA` server device has a status tag for every
connection for that purpose.

**In the example plant:** one S7 connection per process stage; one Modbus TCP connection per pumping station, read
through the station's gateway. How to add them: [Devices and Tags](HowTo-Devices-and-Tags.md).

### Settings

The server reads its settings at start from `_appdata/settings.js`, created from the defaults at the first start. An
administrator changes most of them in the editor (**Settings**, gear icon); those are saved in
`_appdata/mysettings.json` and win over `settings.js`. The dialog tells you which change applies at once and which
waits for a restart. A few settings stay in `settings.js` or the environment, because a wrong value could make the
server unreachable (port, base path, HTTPS, folders, gateway role). Environment variables (`PORT`, `BASE_PATH`,
`FUXA_*`) win over both, which is handy for services and containers. Every setting is described in
[Settings](Settings.md).

## What you add to the project

### History

**Its job.** Records the values of the tags you choose, so operators can see trends ("how did the level go last
night?"), and so reports, history tables and scripts can use past values. Per tag you choose: on every change, or at an
interval.

**Do you need it?** Almost always. Leave it off only on a pure control panel where nobody looks back.

**Which database.** This is the main decision:

| Choose | When |
|---|---|
| SQLite (default) | One server, up to a few thousand recorded tags. Nothing to install. Set a retention time, or the files keep growing |
| PostgreSQL | You already run PostgreSQL for the project store, or IT wants one database they back up. It can share the project store's connection |
| InfluxDB, QuestDB, TDengine | Many fast-changing tags, years of data, or other tools (Grafana) reading the history |

With two or more servers ([high availability](#high-availability), [scaled mode](#scaled-mode)), all of them must
write to the same history database: SQLite, which lives on one machine, doesn't work there.

**When the database fails.** The live screens are not affected. Up to 100 000 samples wait in memory and are written
when the database is back; beyond that the oldest are lost. A gateway that loses its link keeps its own buffer and
fills the gap when it reconnects (see [Gateways](#gateways)).

**In the example plant:** PostgreSQL on the same database as the project, levels and flows recorded every minute,
pump states on change, kept for five years.

### Alarms and notifications

**Its job.** Watches tags and tells the operators when something is wrong: an alarm appears in the alarm list, the
operator acknowledges it, and the alarm history keeps who saw what and when. Each alarm has up to four levels
(High High, High, Low, Message), each with its own condition, delay (so a spike doesn't trigger it) and text. An alarm
can also act: show a popup, set a tag, run a script. **Notifications** send alarms by e-mail or through a web service (Telegram, a chat), for example to the person
on call.

**Do you need it?** Almost always. A screen nobody watches all night needs alarms that reach someone.

**What it needs.** For e-mail, a mail server (**Settings → SMTP**). The alarm state and history are kept with the
project, so another server of the same store sees them.

**Mind this.** Alarms are checked by the server, not the browser: they work with no screen open. They are only as
good as the delays and limits you set; an alarm list that is always full is ignored. Start with few alarms that each
mean "someone must act".

**In the example plant:** High High on every reservoir level, "communication lost" on every pumping station, e-mailed
to the on-call technician at night. See [Setup Alarms](HowTo-setup-Alarms.md) and
[Configure Events](HowTo-configure-events.md).

### Users and security

**Its job.** Decides who may do what: engineers change the project, operators run the plant, visitors only look.

**How it works for you.**

* Security is **on** by default: the editor asks for a password; the views don't, until you say so.
* Each user is in **groups** (viewer, operator, engineer, ..., administrator), or, if you prefer, in **roles** you
  name yourself. With them you decide who may open a project or a screen, who sees an element (a "Start" button only for
  operators), and who may write a tag.
* **Single sign-on**: users sign in with their company account (Microsoft Entra ID, Keycloak, Okta, ...), and the
  groups they have there become their bSCADA groups. Nobody keeps a second password, and someone who leaves the company
  loses access when IT closes the account ([Single sign-on](oidc-security.md)).
* **Tokens.** After signing in, the browser holds a short sign-in token (`tokenExpiresIn`) signed with the token
  secret (`secretCode`): anyone who knows the secret can make tokens, so set your own. Roles instead of groups are
  turned on with `userRole: true`.
* **API keys** (**Connect → API Keys**) let other programs (and gateways) call bSCADA. A key has administrator rights, so treat it like the
  administrator's password; a gateway's key can be limited to that gateway. The REST API is described at `/api-docs` when Swagger is turned on in
  **Settings → System**.

**Do this first.** Change the `admin` / `123456` password and set your own token secret right after installing
([Do this in every scenario](Setup-Scenarios.md#do-this-in-every-scenario)).

**In the example plant:** single sign-on with the company's Microsoft accounts; the "SCADA engineers" group maps to
administrator, "Operators" to operator. The views require a sign-in, because the office network reaches the server.

### Scripts

**Its job.** JavaScript functions for what the PLC doesn't do: calculations across several PLCs, a sequence that spans
machines, a value fetched from a web service, a message sent to another system. A **server** script runs on the server:
when a button calls it, when an event happens, at an interval, at set times, or once at start. A **client** script runs
in the operator's browser, for things like opening a screen. Scripts read and write tags and read the history
([Configure Script](HowTo-configure-Script.md)).

**Do you need it?** When you have such logic. Many projects have none.

**Mind this.** A server script is not a PLC: don't put safety or fast interlocks in it. It runs only while the server
runs, and its timing depends on the server's load. Keep the protection in the PLC and use scripts for
supervision. On a [gateway](#gateways) only the tag scale scripts run.

**In the example plant:** a script that adds up the flow of the 12 stations every hour into one "total pumped" tag.

### Scheduler

**Its job.** Switches tags by the clock: on and off at times of day, on chosen weekdays or days of the month, and can
run an action when a period starts or ends. Operators change the times themselves, from the scheduler widget on a
screen, without an engineer. The schedules are kept in the project store ([Scheduler](HowTo-Scheduler.md)).

**Do you need it?** When the operators set times: lighting, heating, pumping at night when power is cheap. If the time
is fixed and the engineer sets it, a script at set times does the same.

**In the example plant:** the reservoir pumps run between 23:00 and 06:00 on the cheap tariff; operators move the times
in summer.

### Recipes

**Its job.** A recipe is a named set of set points (a product, a batch, a season): the operator loads it into the
machines in one action, or saves the machine's current values as a new recipe ([Recipes](HowTo-Recipes.md)).

**Do you need it?** When the same machines run with several sets of parameters: production lines with product changes,
batch processes. Not in most utilities. Recipes run only for the open project.

### Reports

**Its job.** A PDF made every day, week or month (or when an engineer asks for it) from tag values, history, alarms and
charts (also charts fed by Repeater data, drawn for the report's period), stored on the
server and optionally sent by e-mail.

**Do you need it?** When someone outside the control room wants the figures on paper: a customer, an authority,
management.

**What it needs.** The [history](#history) of the tags in the report; a mail server to send it; for a chart item,
the **Chart image for Report** plugin (**Settings → Plugins**). Reports are stored in
`_reports` on the server and run only for the open project.

**In the example plant:** the monthly volume report for the water authority, e-mailed on the first of the month.

### Node-RED

**Its job.** A visual flow editor, built in and turned on in **Settings → System**, for links to other systems. It runs at `/nodered`,
with its dashboard at `/dashboard`, and is preinstalled in the Docker image. Use it to send
values to an ERP, read a weather forecast, write to a cloud service, react to an alarm with a Teams message. It comes
with bSCADA nodes to read and write tags, react to alarms and events, and read the history
([Node-RED](HowTo-Node-Red.md)).

**Script or Node-RED?** Both can do most of the same things. Use a script for logic that belongs to the process and
that the engineers maintain with the project. Use Node-RED for integrations with many steps (HTTP, files, other
protocols, message formats), where its ready-made nodes save code, or when the people who maintain the integration are
not the SCADA engineers.

**Mind this.** Node-RED runs inside the bSCADA server: a heavy flow slows the server, and a flow can do anything the
server can. Only administrators open it.

### Plugins

**Its job.** Some drivers (Modbus, OPC UA, ...) and packages your scripts need are installed while bSCADA runs, from
**Settings → Plugins**. A plugin installed there is remembered with the project, so every other server and gateway of
the same store installs it by itself.

Plugins are installed in `_pkg`. A plugin can also be installed with the command `npm run plugins` (with bSCADA
stopped), but then it is not recorded in the store and other servers don't get it.

**On a site without internet,** point bSCADA at your company's package mirror (`plugins.registry`), or copy offline
bundles (`npm run plugins -- pack`) made on a machine with internet ([A site without internet access](Setup-Scenarios.md#a-site-without-internet-access)).

## Reaching devices that are far away

There are three ways to read a device, and choosing the right one decides most of the setup:

| | Server reads it directly | Through a gateway | Through another bSCADA (FuxaRemote) |
|---|---|---|---|
| Device reachable from the server | Yes, needed | No | No |
| Something installed at the site | Nothing | A gateway (no screens) | A full bSCADA |
| Where the project is edited | Central | Central, in one project | At every site, and centrally |
| Local screens at the site | No | No | Yes, working without the centre |
| Who opens the connection | Server → device | Site → centre (no open port at the site) | Centre → site (port open at the site) |
| Tags that reach the centre | All | Every tag of the assigned devices | The tags you choose to mirror |
| History when the link drops | Gap | Filled when the link is back | Kept at the site; central gap |

### Gateways

**Its job.** A gateway is bSCADA started without screens or editor, placed where the devices are. It reads the
devices that the project assigns to it and sends their values to the main server; writes from the screens go back to
it. You still edit everything in one project on the main server: the gateway gets its list of devices from there.

**Do you need it?** When the devices are in a network the server can't reach: remote sites behind 4G routers, a
customer's network, a PLC network closed by a firewall. Also to take the polling load off the main server when there
are many devices.

**What it needs.** A small machine at the site (an industrial PC, a Raspberry Pi), an API key from the main server,
and an outgoing connection from the site to the main server (a WebSocket to `<server>/gateway`, the
**gateway hub**). `GET /api/gateways` on the main server lists the connected gateways. The site needs **no** open inbound port: the gateway
calls the centre, which is what plant IT and 4G providers usually allow.

**When the link drops.** On the main server the site's values turn bad and writes to it fail. The gateway keeps
reading and remembers the changes (on disk, so a restart doesn't lose them), and when the link is back it fills the
history gap with the original times. It also keeps its configuration, so it keeps reading even if it restarts while
the main server is down. How long it can bridge depends on how many values change; see
[Gateways › Backfill](HowTo-Gateway.md#backfill).

**In the example plant:** one Raspberry Pi gateway per pumping station, next to the 4G router. When a station's 4G
drops for an hour at night, its trend has no hole the next morning. See [Gateways](HowTo-Gateway.md).

### Another bSCADA as a connection (FuxaRemote)

**Its job.** Each site has its own complete bSCADA, with its own project, screens and history; a central bSCADA reads
the tags you choose from each of them, for an overview.

**Do you need it?** When every site must run on its own with a local HMI, even when the link to the centre is down for
days, and when each site has its own engineers. Otherwise prefer gateways: one project to maintain instead of thirteen.

**What it needs.** An open port at every site, reachable from the centre. See
[Remote bSCADA servers](HowTo-Remote-FUXA.md).

### Several projects on one server

**Its job.** One server runs several separate projects at once, each with its own devices, history, alarms, scripts
and schedules. Operators open a project's screens with its name in the address
([Several projects running](HowTo-Project-Runtimes.md)).

Turn it on in **Settings → Availability** (or `runtimeProjects` in the settings); the views of a project are opened with
`?project=<name>`.

**Do you need it?** When one machine serves several lines, buildings or customers that you want to keep as separate
projects, so a change to one never touches another. The editor works on one project at a time, and recipes and reports
run only for that one.

## Keeping it running

### The project store: SQLite or PostgreSQL

**Its job.** A **project** is everything the editor builds: views, connections and tags, alarms, scripts, texts,
recipes, notifications, reports, the layout and the project settings. All the projects of a server live in one
**project store**, together with each project's alarm state and history, its schedules and the plugins it needs.

| Choose | When |
|---|---|
| SQLite (default) | One server. It is a single file on the server; nothing to install or run |
| PostgreSQL | Two servers or more (editing from several servers, high availability, scaled mode), or IT wants the project in a database they back up and monitor. Users and security settings move there too, so every server shares them; the servers see each other's changes at once (PostgreSQL `LISTEN`/`NOTIFY`) |

You can switch later: the editor copies the project from one store to the other
([Project storage migration](storage-migration.md)). How the tables are laid out: [Project storage schema](storage-schema.md).

### High availability

**Its job.** Two servers (or more) share one PostgreSQL store. One is active and does the work; the other waits. When
the active one stops, crashes or loses the database, the other takes over within about 15 seconds, with the same
project, users and alarm state ([High availability](HowTo-High-Availability.md)). The active server holds a lease in the
database, so two servers never process at the same time.

**Do you need it?** When the control room must not go dark because one machine broke or is being updated. You can also
update the servers one after the other without stopping supervision.

**What it needs.** PostgreSQL for the project store and for the history (not SQLite); a load balancer with the health check `GET /api/ha/health` (`200` on the
active server, `503` on a standby), so the operators' browsers reach whichever server is active; gateways given both
server addresses. The PostgreSQL database is now the part that must not fail: run it with its own replication, or on a
service that IT keeps available.

**What is lost at a takeover.** Values read during the switch (up to the lease time, 15 s by default) are not
recorded, except those read by gateways, which fill the gap. The browsers reconnect by themselves.

**High availability or scaled mode?** High availability protects against a server failure; it doesn't make the
project bigger, because only one server works at a time. Scaled mode makes the project bigger. Most plants need the
first and never the second.

**In the example plant:** two Linux servers in two buildings, a PostgreSQL cluster run by IT, a load balancer in front.

### Scaled mode

**Its job.** Spreads one very large project over several servers that all work at once: **front** servers serve the
editor, the views and the API, all active behind a load balancer; **workers** read the devices (split between them in
shards) and run the history, alarms, scripts and schedulers. They share the values and commands over **Redis** and
coordinate through the PostgreSQL store. If one of them fails, the
others take over its share ([Scaling out](HowTo-Scaling.md)).

**Do you need it?** Only beyond what one server carries: about 30 000 tags, or thousands of value changes per second
(see [Scaling benchmarks](Scaling-Benchmarks.md) for measured figures). Measure first: one server, possibly with
[gateways](#gateways) taking the polling load, is much simpler to run.

**What it needs.** PostgreSQL, Redis, a load balancer, and someone who looks after all of it. It has been tested on one
machine but not yet measured on a real cluster; plan a load test of your own before relying on it.

## Which part runs where

When you start several copies of bSCADA in different roles, each does only part of the work:

| Part | Single server | Gateway | High availability, standby | Scaled, front | Scaled, worker |
|---|---|---|---|---|---|
| Editor, views, REST API | Yes | No | Yes (no live values) | Yes | No |
| Reads devices | Yes | Its own devices | No | No | Its share |
| History, alarms, scripts, scheduler | Yes | Scale scripts only | No | No | Yes |
| Accepts gateways | Yes | No | No (refuses them) | Yes | No |
| Needs PostgreSQL | No | No | Yes | Yes | Yes |
| Needs Redis | No | No | No | Yes | Yes |

## Where your data is

Everything a server keeps is in two places: its data folders and, if you use it, the PostgreSQL database. Back up both
and you can rebuild the server on another machine ([Backups and updates](Setup-Scenarios.md#backups-and-updates)).

The data folders are next to the code, in the `server` folder, or in the folder given with `--userDir` (the `userDir`
environment variable). Give a user directory, to keep the data apart from the code and survive updates.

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
