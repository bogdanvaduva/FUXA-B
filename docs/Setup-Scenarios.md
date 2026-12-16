# Setup scenarios

Each scenario below is a complete setup for one common situation: when to use it, what you need, the steps, and how
to check that it works. Start with the smallest scenario that fits and add the others when you need them: they build
on each other (a plant server can later get gateways, PostgreSQL, a second server, ...). What each part does is
explained in [What each component does](Components.md).

| You want | Scenario |
|---|---|
| To try bSCADA | [Try it on one computer](#try-it-on-one-computer) |
| One server for a plant | [A plant server on Linux](#a-plant-server-on-linux) or [with Docker](#a-plant-server-with-docker) |
| HTTPS, a domain name, a sub-folder | [HTTPS behind a reverse proxy](#https-behind-a-reverse-proxy) |
| A touch screen at the machine | [A panel PC at the machine](#a-panel-pc-at-the-machine) |
| The project and history in a real database | [Project and history in PostgreSQL](#project-and-history-in-postgresql) |
| Devices in networks the server can't reach | [Devices at remote sites, through gateways](#devices-at-remote-sites-through-gateways) |
| A local HMI at every site and a central overview | [A local HMI per site and a central overview](#a-local-hmi-per-site-and-a-central-overview) |
| Several lines or buildings on one server | [Several projects on one server](#several-projects-on-one-server) |
| Several engineers, several servers | [A team of engineers](#a-team-of-engineers) |
| No single point of failure | [Two servers, one takes over](#two-servers-one-takes-over-high-availability) |
| More than about 30 000 tags | [A very large project](#a-very-large-project-scaled-mode) |
| The company's sign-in | [Company single sign-on](#company-single-sign-on) |
| No internet access on site | [A site without internet access](#a-site-without-internet-access) |
| Data to and from other systems | [Connect other systems](#connect-other-systems) |
| Keep it running for years | [Backups and updates](#backups-and-updates) |

## Do this in every scenario

Whatever the setup, do these right after the first start:

1. **Change the default password.** Open `http://<server>:1881/editor`, sign in with `admin` / `123456`, open
   **Setup → Users**, edit `admin` and set a strong password. Anyone who knows the default password can change the
   project.
2. **Set your own token secret.** In **Settings → System**, set the secret (or `secretCode` in
   `_appdata/settings.js`) to a long random text. It signs the sign-in tokens.
3. **One account per person.** Add the engineers (group administrator, the only group that may edit) and the
   operators in **Setup → Users**.
4. **Decide whether the views need a sign-in.** By default anyone who reaches the server sees the views
   (`secureOnlyEditor: true`). For operators to sign in, turn off *sign-in only for the editor* in **Settings → System**.
5. **Plan the backups** ([Backups and updates](#backups-and-updates)).

## Try it on one computer

**When:** you want to see bSCADA, build a first project, or run a single machine where the PC is both the server and
the screen.

**Option A, the desktop app.** Download the app for your system from the
[Electron builds](https://github.com/bogdanvaduva/bSCADA/actions/workflows/electron_latest.yml) (you need to be signed in
to GitHub), install it and start it. It runs the server and opens the editor in its own window.

**Option B, Docker.** With [Docker](https://docs.docker.com/get-docker/) installed:

```bash
docker run -d --name bscada -p 1881:1881 ghcr.io/bogdanvaduva/bscada:latest
```

Open `http://localhost:1881/editor` and sign in with `admin` / `123456`. Then follow [First project](Getting-Started.md):
add a connection (or use internal tags to try without a device), draw a view, open `http://localhost:1881` to see it
running.

**Check:** the view shows values and the connection is green in **Connect → Connections**.

To keep this trial, add volumes (see the next scenarios); without them the project is lost when the container is
removed.

## A plant server on Linux

**When:** one server for one plant, installed as a service that starts with the machine. This is the base of most of
the other scenarios.

**You need:** a Linux machine (Debian, Ubuntu, ...) that reaches the devices, Node.js 22, git.

1. Install Node.js 22 and the build tools (the S7 and SQLite drivers are compiled at install):

    ```bash
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs git python3 build-essential
    ```

2. Create a user for the service, a folder for the code and one for the data:

    ```bash
    sudo useradd --system --create-home --home-dir /opt/bscada bscada
    sudo mkdir -p /var/lib/bscada && sudo chown bscada: /var/lib/bscada
    sudo -u bscada git clone https://github.com/bogdanvaduva/bSCADA.git /opt/bscada/app
    cd /opt/bscada/app/server && sudo -u bscada npm ci --omit=dev
    ```

    The client is already built in the repository (`client/dist`): only the server needs `npm ci`. Note the commit you
    installed (`git rev-parse --short HEAD`) so you can install the same one on other servers.

3. Create the service `/etc/systemd/system/bscada.service`:

    ```ini
    [Unit]
    Description=bSCADA
    After=network-online.target
    Wants=network-online.target

    [Service]
    User=bscada
    WorkingDirectory=/opt/bscada/app/server
    ExecStart=/usr/bin/node main.js --userDir /var/lib/bscada
    Environment=NODE_ENV=production
    Restart=always

    [Install]
    WantedBy=multi-user.target
    ```

    `--userDir` keeps the data (`_appdata`, `_db`, `_logs`, ...) in `/var/lib/bscada`, apart from the code, so an
    update never touches it.

4. Start it and open the port:

    ```bash
    sudo systemctl daemon-reload
    sudo systemctl enable --now bscada
    sudo ufw allow 1881/tcp        # if the firewall is on
    ```

5. Do the steps of [Do this in every scenario](#do-this-in-every-scenario), then build or import the project.

**Check:** `systemctl status bscada` is *active (running)*; `journalctl -u bscada -f` or
`/var/lib/bscada/_logs` show `bSCADA started!`; the editor opens at `http://<server>:1881/editor`.

A Windows server works the same way with `node main.js --userDir C:\bscada-data` run as a service (for example with
NSSM), or with the [headless binary](Installing-and-Running.md#running-headless-binaries).

## A plant server with Docker

**When:** the same as above, on a machine that runs containers.

1. Create a folder with this `compose.yml` (the repository has a shorter one):

    ```yaml
    services:
      bscada:
        image: ghcr.io/bogdanvaduva/bscada:latest
        restart: unless-stopped
        ports:
          - '1881:1881'
        environment:
          - TZ=Europe/Bucharest           # your time zone: alarm and history times
        volumes:
          - ./appdata:/usr/src/app/FUXA/server/_appdata
          - ./db:/usr/src/app/FUXA/server/_db
          - ./logs:/usr/src/app/FUXA/server/_logs
          - ./images:/usr/src/app/FUXA/server/_images
          - ./widgets:/usr/src/app/FUXA/server/_widgets
          - ./reports:/usr/src/app/FUXA/server/_reports
          - ./pkg:/usr/src/app/FUXA/server/_pkg     # installed plugins survive a new container
    ```

2. Start it: `docker compose up -d`. Then do [Do this in every scenario](#do-this-in-every-scenario).

**Devices and the network.** The default (bridge) network reaches devices over TCP (Modbus TCP, S7, OPC UA, MQTT,
...). Use `network_mode: host` (Linux only, remove `ports:` then) for protocols that use broadcasts, such as BACnet
discovery. For a serial device (Modbus RTU) pass it to the container:

```yaml
    devices:
      - /dev/ttyUSB0:/dev/ttyUSB0
```

**Pin the version.** `latest` moves with every release; for a plant use a release tag (`ghcr.io/bogdanvaduva/bscada:X.Y.Z`)
or your own build ([Build Custom Docker Image from Source](Installing-and-Running.md)).

**Check:** `docker compose ps` shows the container *running*; `docker compose logs -f` shows `bSCADA started!`.

## HTTPS behind a reverse proxy

**When:** users reach bSCADA over the company network or the internet, with a name (`scada.example.com`), HTTPS, or
below a sub-folder of an existing site (`https://example.com/bscada/`).

bSCADA itself speaks HTTP; put a reverse proxy (nginx, Apache, Traefik, Caddy, IIS) in front that holds the
certificate.

1. Only for a sub-folder: give bSCADA the base path, in the service (`--basePath /bscada`), the container
   (`BASE_PATH=/bscada`) or `settings.js` (`basePath: '/bscada'`). For a name of its own (`scada.example.com`) you
   need no base path.
2. Configure the proxy to forward everything to bSCADA **and pass the WebSocket upgrade** (without it the views show
   no values). nginx for a name of its own:

    ```nginx
    server {
        listen 443 ssl;
        server_name scada.example.com;
        ssl_certificate     /etc/ssl/scada.crt;
        ssl_certificate_key /etc/ssl/scada.key;

        location / {
            proxy_pass http://127.0.0.1:1881;
            proxy_http_version 1.1;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
            proxy_set_header Host $host;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
            proxy_read_timeout 1h;            # keep idle WebSockets open
        }
    }
    ```

    For a sub-folder and for Apache, see [Under a reverse proxy](Installing-and-Running.md#under-a-reverse-proxy).
3. Close port 1881 to everything but the proxy (firewall, or bind the container port to `127.0.0.1:1881:1881`).
4. Turn on **Refresh-cookie sign-in** (**Settings → System**) if users should stay signed in across token expiry.

**Check:** `https://scada.example.com/editor` signs in, and a view shows live values (the WebSocket works).
Gateways then connect to `https://scada.example.com` (with the base path, if any).

## A panel PC at the machine

**When:** a touch screen next to the machine shows the views, full screen, and starts by itself.

* **The panel is the server too** (one machine, no network): install the desktop app, or the server and a kiosk
  browser on the panel.
* **The server is elsewhere**: the panel only shows the views. Start a browser in kiosk mode on the view address, for
  example on Linux:

    ```bash
    chromium --kiosk --noerrdialogs --disable-session-crashed-bubble http://scada.example.com:1881/
    ```

    and put that command in the session's autostart. For a lighter, locked down kiosk, see
    [Setting up as an HMI](Installing-and-Running.md) (a small Electron app that only opens the view address).

Set the start view, the navigation and whether the header is shown in **Design → Layout**
([UI Layout](HowTo-UI-Layout.md)). To show one view on several panels, see [Use Same View](HowTo-use-same-view.md).
If the operators should sign in, turn off *sign-in only for the editor* and give the panel's account the operator
group; with **Refresh-cookie sign-in** it stays signed in for the refresh expiration (up to 30 days).

**Check:** reboot the panel: it comes back on the view without a keyboard.

## Project and history in PostgreSQL

**When:** you want one database that IT backs up and monitors, or you will add a second server (editing from several
servers, high availability, scaled mode all need it).

**You need:** PostgreSQL 13 or later reachable from the server.

1. Create the database and user:

    ```sql
    CREATE USER fuxa WITH PASSWORD 'change-me';
    CREATE DATABASE fuxa OWNER fuxa;
    ```

    Allow the bSCADA server in `pg_hba.conf` and check from the server:
    `psql -h <db host> -U fuxa -d fuxa -c 'select 1'`. bSCADA creates its tables itself.
2. Move the project: in the editor, **Settings → Project storage**, select **PostgreSQL**, fill the connection (pick
   a schema, for example `bscada`), **Test connection**, then **Switch and copy project**. The project, its alarm
   history, schedulers, users, roles and security settings are copied; nothing is lost if the copy fails.
3. Move the history to the same database: **Settings → DAQ storage → PostgreSQL → Use the project's connection**,
   table name `data`. The history recorded so far in SQLite stays in `_db` (it is not moved).
4. If views or the navigation read the database with Repeater queries, give them a read-only login (`reader`, see
   [DAQ storage SQL queries](Settings.md#daq-storage-sql-queries-postgresql)).

**Check:** **Project storage → In use** shows PostgreSQL with your schema; after a restart the project is still
there; `select count(*) from bscada.data` grows.

Details and the command-line way: [Project storage migration](storage-migration.md).

## Devices at remote sites, through gateways

**When:** the devices are in networks the main server can't reach (other plants, pumping stations, behind NAT or a
firewall), and you want to configure everything centrally. The gateway connects out to the main server; the site
needs no open inbound port.

**You need:** the main server reachable from the site (ideally over HTTPS), a small machine at the site (a PC,
an industrial PC, a Raspberry Pi with Docker or Node 22).

On the **main server**:

1. **Setup → API Keys**: create a key for the site and set **Bound gateway** to its id, for example `plant-1`. A bound
   key works only for that gateway's connection, so it can be disabled alone.
2. In the editor, add the site's connections as usual and type `plant-1` in their **Gateway** field. The main server
   does not connect to them itself.

On the **site machine**, start bSCADA with the role gateway. With Docker:

```bash
docker run -d --name bscada-gateway --restart unless-stopped \
  -e FUXA_ROLE=gateway \
  -e FUXA_GATEWAY_ID=plant-1 \
  -e FUXA_GATEWAY_SERVER=https://scada.example.com \
  -e FUXA_GATEWAY_APIKEY=<the key> \
  -v gw_appdata:/usr/src/app/FUXA/server/_appdata \
  -v gw_pkg:/usr/src/app/FUXA/server/_pkg \
  ghcr.io/bogdanvaduva/bscada:latest
```

or as a service ([A plant server on Linux](#a-plant-server-on-linux)) with the same variables in the unit file
(`Environment=FUXA_ROLE=gateway`, ...). The `_appdata` volume keeps the cached configuration and the backfill buffer,
so the gateway restarts and keeps reading while the main server is away. It needs no port.

**Check:** on the main server `GET /api/gateways` (as administrator) lists `plant-1` connected with its devices, and the
site's values appear in the views. Unplug the site's network for a minute: values go `null` on the main server,
then return, and the history chart has no gap (backfill).

**Several sites:** one gateway per site, each with its own id and key. **Two main servers:** give every address,
`FUXA_GATEWAY_SERVER=https://a.example.com,https://b.example.com`. **No internet at the site:** the gateway installs
the drivers it needs from the main server's list; see [A site without internet access](#a-site-without-internet-access).
Everything else: [Gateways](HowTo-Gateway.md).

## A local HMI per site and a central overview

**When:** every site must have its own full HMI (editor, views, alarms) that keeps working alone, and a central server
shows a part of every site.

1. At each site, set up a [plant server](#a-plant-server-on-linux) with its own project, and create an API key on it
   for the central server.
2. Open the site's port 1881 (or its HTTPS proxy) to the central server only.
3. On the central server, add one **FuxaRemote** connection per site (address and key), then pick the site tags to
   mirror. Use them in central views, alarms, history as any tag; writes go back to the site.

**Check:** the FuxaRemote connection is green; stopping a site server turns its tags `null` centrally while the other
sites keep working.

Compared with gateways: the configuration stays at each site and the central server connects to the sites (inbound
port at each site). See [Remote bSCADA servers](HowTo-Remote-FUXA.md) and
[Gateways and FuxaRemote](Architecture.md#gateways-and-fuxaremote).

## Several projects on one server

**When:** one server runs several lines, buildings or customers kept as separate projects, each with its own views,
connections, alarms and users.

1. Create the projects in the editor (one project per line), and decide which one the editor opens.
2. In **Settings → Availability**, tick the other projects that must run, **Save**, and restart the server (or set
   `runtimeProjects: ['line-2', 'utilities']` in `settings.js`).
3. Give each project its permission (the groups or roles that may open it) in the projects list, and each user the
   right groups.
4. Give each team its address: `http://<server>:1881/home?project=line-2`.

**Check:** `GET /api/runtimes` (administrator) shows every project `running`; a user of line 2 sees only line 2.

Recipes and reports run only for the open project, and the editor edits the open project. See
[Several projects running](HowTo-Project-Runtimes.md).

## A team of engineers

**When:** several engineers build the same project.

* **On one server:** nothing to set up. Give each engineer an administrator account. A view someone else is editing
  shows an orange people icon, and a save based on an old version is refused with a message to reload, so no one
  overwrites someone else's work.
* **On several servers** (for example one per office, or a test and a production server working on the same store):
  put the project in [PostgreSQL](#project-and-history-in-postgresql), then on each other server use
  **Project storage → Use project in storage** with the same database and schema. **Never "Switch and copy project"
  on the second server**: it copies its empty project over the shared one. Changes made on one server appear on the
  others at once, and the engineers see who edits what on every server. Run the same bSCADA version everywhere.

Without high availability every server of the store runs the project (reads the devices, records history): only do
that with devices that tolerate several readers and a shared history database, or use
[high availability](#two-servers-one-takes-over-high-availability) so only one server processes.

See [Editing together](HowTo-Editing-Together.md).

## Two servers, one takes over (high availability)

**When:** the plant must keep running when a server fails or is updated.

**You need:** two (or more) servers with the same bSCADA version, a PostgreSQL store (itself made highly available,
for example with replication or a managed service), and a load balancer or a virtual IP in front.

1. Server A: [Project and history in PostgreSQL](#project-and-history-in-postgresql), with the history on the project's
   connection so both servers write the same history.
2. Server B: install it, then **Project storage → Use project in storage** with the same connection (never "Switch and
   copy project").
3. Copy what is not in the store from A to B: the API keys (`_appdata/apikeys.fuxap.db`, B stopped), the uploaded
   images and files (or a shared folder), the SMTP and server settings.
4. On each server, **Settings → Availability**: high availability on, a unique node name (`scada-a`, `scada-b`),
   the same takeover time (15 s). Or `FUXA_HA_ENABLED=true` and `FUXA_HA_NODE=scada-a` in the service.
5. Restart both. Point the load balancer at both, with the health check `GET /api/ha/health` (200 on the active server,
   503 on the standby).
6. Give the gateways both addresses.

**Check:** `curl -i http://<a>:1881/api/ha/health` answers 200, B answers 503. Stop A: within about 15 s B answers
200, its log says `is now active`, the views reconnect, the gateways move to B.

Step by step with HAProxy, the takeover tests and troubleshooting:
[High availability › Setup](HowTo-High-Availability.md#setup-step-by-step).

## A very large project (scaled mode)

**When:** one project is beyond what one server carries (about 30 000 tags, or many hundreds of views), and you need
to spread the device reading and the users over several servers. Measure first with the load test: below that size,
high availability is simpler.

**You need:** PostgreSQL, Redis 6.2 or later (or Sentinel), a load balancer, and at least two servers.

1. Put the project and the history in PostgreSQL as for high availability (every server uses the project in the store).
2. Set the same `scale` block (Redis address, password, key prefix, timing) in `settings.js` of every server.
3. Give each server its role and name in the environment: fronts `FUXA_ROLE=front FUXA_NODE=front-1`, workers
   `FUXA_ROLE=worker FUXA_NODE=worker-1`. For a small cluster, two servers with the role `both`.
4. Start them, check `GET /api/scale/status`, and put the fronts behind the load balancer.

**Check:** `/api/scale/status` lists every server alive and the shards spread over the workers; stopping a worker moves
its devices to another within the lease time.

The full procedure, a Docker trial cluster on one machine and the failure tests:
[Scaling out › Set up a cluster](HowTo-Scaling.md#set-up-a-cluster-step-by-step). The scaled mode runs the open project
only.

## Company single sign-on

**When:** users should sign in with their company account (Keycloak, Microsoft Entra ID, Okta, Authentik, ...), and
the groups of the identity provider should decide what they may do.

**You need:** bSCADA reachable over HTTPS ([reverse proxy](#https-behind-a-reverse-proxy)); an administrator of the
identity provider.

1. At the identity provider, register a confidential client (authorization code flow) with the redirect URI
   `https://scada.example.com/api/auth/oidc/callback` (with the base path, if any). Note the issuer URL, client id
   and secret. Add a groups claim if groups should be mapped.
2. In bSCADA, **Settings → System**: authentication on, **Refresh-cookie sign-in** on, **OK**.
3. **Settings → Single sign-on**: on, issuer, client id, secret, redirect URI, the button label, and the group
   mapping (for example `bscada-admins` → `admin`, `bscada-operators` → `operator`). **Save**: the whole configuration
   is checked; then restart the server.
4. Keep a local administrator with a strong password: local sign-in stays available, and it is the way in when the
   identity provider is down.

**Check:** the sign-in page shows the SSO button; signing in creates the user with the mapped groups (**Setup →
Users**). With several servers behind a load balancer, route `/api/auth/oidc/*` with sticky sessions.

All the options: [Single sign-on (OIDC)](oidc-security.md).

## A site without internet access

**When:** the server or the gateways run on a network with no internet access (most plant networks).

* **The bSCADA image or app:** build or pull it where there is internet, then carry it over. For Docker,
  `docker save -o bscada.tar ghcr.io/bogdanvaduva/bscada:<tag>` and `docker load -i bscada.tar` on the site (see
  [Installing and Running](Installing-and-Running.md)); for the headless binary or the desktop app, copy the file.
  For a source install, run `npm ci` where there is internet on the same platform (OS, CPU, Node major version)
  and copy the whole folder.
* **Plugins (drivers):** either point bSCADA at a registry mirror on site (`plugins.registry` in **Settings →
  Server**), or build offline bundles where there is internet on the same platform:

    ```bash
    npm run plugins -- install node-opcua@2.149.0
    npm run plugins -- pack node-opcua --out /media/usb
    ```

    and copy them to `_pkg/offline` of the site server or gateway (or `npm run plugins -- install --file
    /media/usb/node-opcua-2.149.0.tgz`). bSCADA then installs from the bundle without network access.
* **Time:** give the machines an NTP server on site; the history and alarms use their clock.

**Check:** `npm run plugins -- list` on the site machine (bSCADA stopped) shows the plugins installed, and the
connections that need them are green. See [Gateways › Sites without internet access](HowTo-Gateway.md#sites-without-internet-access).

## Connect other systems

**When:** an MES, ERP, BI tool, historian or custom application needs bSCADA's data, or bSCADA needs theirs.

| Need | Use |
|---|---|
| Another program reads or writes tags, alarms, history | The REST API with an API key (header `x-api-key`); turn on Swagger in **Settings → System** to see it at `/api-docs` |
| Data from or to an SQL database | An **ODBC** connection ([ODBC](HowTo-ODBC.md)), the Repeater on a database ([Repeater](HowTo-Repeater.md)), or the history in PostgreSQL read directly by the BI tool (with a read-only login) |
| Messages with an MQTT broker | An **MQTT** connection: subscribe and publish tags |
| Flows, protocols without a driver, e-mail, files, cloud services | [Node-RED](HowTo-Node-Red.md) inside bSCADA, with the bSCADA nodes |
| Logic in code | Server scripts ([Configure Script](HowTo-configure-Script.md)), for example a WebSocket client ([WebSockets](HowTo-WebSockets.md)) |

Give every outside system its own API key, so you can withdraw one without touching the others.

## Backups and updates

**What to back up**

| Setup | Back up |
|---|---|
| SQLite (default) | The user directory: `_appdata` (project, users, API keys, settings), `_db` (history), `_images`, `_widgets`, `_reports`. Stop bSCADA for the copy, or copy the SQLite files with `sqlite3 <file> ".backup <copy>"`. |
| PostgreSQL store | `pg_dump` of the bSCADA schema (project, users, alarms, schedulers, and the history if it is on the project's connection), plus `_appdata/settings.js`, `mysettings.json`, `apikeys.fuxap.db` and `_images` of each server. |
| Gateway | Nothing essential: its configuration comes from the main server. Keep its start settings (id, server, key). |

Also export the project from the editor before big changes ([Working in the editor › Projects](Editor.md#projects)).

**Updating**

1. Back up (above), and read the **Unreleased** / release notes in the CHANGELOG.
2. Update the code:
    * from source: `git fetch && git checkout <commit or tag>`, then `npm ci --omit=dev` in `server`, then restart the
      service;
    * Docker: change the image tag in `compose.yml`, then `docker compose pull && docker compose up -d`;
    * desktop app or headless binary: install the new one; the data stays.
3. Settings added by the new version are merged in at start; the project is upgraded in place.
4. Open the editor and the main views and check them.

With several servers (editing together, high availability, scaled mode) update all of them to the same version:
with high availability, update the standby, let it take over (stop the active one), then update the other.
