# High availability

You can run several bSCADA main servers on one PostgreSQL project store. One of them is **active**: it reads the devices, records history and runs the alarms, scripts, scheduler and the projects in `runtimeProjects`. The others are on **standby**. They load the project, so they can serve the editor and the views, but they don't process it. If the active server stops or loses the database, a standby server takes over within the lease time (15 seconds by default).

```
                 load balancer (GET /api/ha/health)
                 ┌───────────────┴───────────────┐
        server A (active)               server B (standby)
                 └──────── PostgreSQL store ─────┘
   gateways: server 'https://a.example.com,https://b.example.com'
```

## How it works

* **Lease.** The active server holds a lease on the open project in the table `fuxa_ha_lease` of the PostgreSQL store, and renews it every third of the lease time. A server takes the lease only when it's free or has expired.
* **Takeover.** When the lease expires, the next standby server to claim it becomes active and starts the processing. A server that stops cleanly (`SIGINT` or `SIGTERM`) releases the lease, so another server takes over at its next claim, within a third of the lease time.
* **Losing the database.** If the active server can't renew the lease, it goes back to standby and stops processing before the lease can expire: at the last renewal attempt that is still inside the lease (after about two thirds of the lease time). A lease query that hangs is stopped after 5 seconds. This stops two servers from processing the project at the same time.
* **Gateways** connect only to the active server. A standby server closes their connection with code `4503 standby`, and they move on to the next server URL at once. When a server goes to standby, it disconnects its gateways.
* **Changes** saved on any server reach the others through the PostgreSQL store (LISTEN/NOTIFY), as with several servers sharing one store.

## Setup, step by step

This example sets up two servers, `scada-a` (10.0.0.11) and `scada-b` (10.0.0.12), a PostgreSQL server
(10.0.0.20) and an HAProxy load balancer in front of them. Three or more servers work the same way: repeat the steps
of server B.

### Before you start

* **Same version on every server.** Install the same bSCADA commit on every server of the group (Node 22, see
  [Installing and Running](Installing-and-Running.md)). The version is shown in the editor and by `GET /api/version`.
* **PostgreSQL** (13 or later) reachable from every server on its port (5432). It is the only shared part: make it
  highly available on its own (replication, a managed service) if you don't want it to be the single point of
  failure.
* **A unique node name** for each server (below, `scada-a` and `scada-b`). The lease is kept by name and its expiry
  uses the clock of PostgreSQL, so the clocks of the bSCADA servers don't have to match.
* **One open project.** High availability protects the open project (`storage.project`) and the projects of
  `runtimeProjects`; every server of the group must open the same one.

### 1. Prepare the database

On the PostgreSQL server, create a user and a database (pick your own password):

```sql
CREATE USER fuxa WITH PASSWORD 'change-me';
CREATE DATABASE fuxa OWNER fuxa;
```

Allow the two bSCADA servers in `pg_hba.conf`, for example:

```
host  fuxa  fuxa  10.0.0.11/32  scram-sha-256
host  fuxa  fuxa  10.0.0.12/32  scram-sha-256
```

and reload PostgreSQL. Check from each bSCADA server: `psql -h 10.0.0.20 -U fuxa -d fuxa -c 'select 1'`.

bSCADA creates its tables itself at start (also the lease table `fuxa_ha_lease`); you don't run any script.

### 2. Server A: put the project in PostgreSQL

Server A is the one that has the project today (or a new installation).

1. Start server A as usual and open the editor as an administrator.
2. **Setup → System → Settings → Project storage**: select **PostgreSQL**, fill host `10.0.0.20`, port `5432`,
   database `fuxa`, schema (for example `fuxa`, or leave `public`), user `fuxa` and the password, then
   **Test connection**.
3. Press **Switch and copy project** and confirm. The project, the users, the roles and the security settings are
   copied to PostgreSQL and the server uses them from now on.

The storage settings are saved in `server/_appdata/mysettings.json`. Details and the command line alternative:
[Project storage migration](storage-migration.md).

### 3. Server B: open the same project

Install bSCADA on server B. **Don't use "Switch and copy project" on server B**: it would copy B's empty project
over the one of server A (the old one is only kept as a backup schema). Choose one of the two ways:

* **From the editor** (B already started once): Project storage → PostgreSQL, fill **the same** connection
  (database **and** schema), **Test connection**: it must say *Project found: N views, M devices*. Then press
  **Use project in storage** and confirm.
* **From settings.js** (B never started yet): create `server/_appdata/settings.js` **before the first start**,
  with only the keys to change (the other ones are merged from the defaults):

    ```js
    module.exports = {
        storage: {
            type: 'postgres',
            postgres: {
                host: '10.0.0.20', port: 5432, database: 'fuxa', schema: 'fuxa',
                user: 'fuxa', password: 'change-me', ssl: false
            }
        }
    };
    ```

    Then start it. Don't do this on a server that already ran on SQLite: there, the change copies the local project
    to PostgreSQL at the next start.

Sign in to server B with an account of server A: the users, the roles and the security settings (including the
token secret) now come from PostgreSQL, so a token signed by one server is accepted by the other.

### 4. Copy what is not in the project store

Each server keeps some files of its own in `server/_appdata` and `server/_images`. Make them the same on every
server:

| What | Where | How |
|---|---|---|
| API keys (used by the gateways) | `_appdata/apikeys.fuxap.db` | Create the keys on server A, stop server B, copy the file to B, start B. Repeat after a key change. |
| Uploaded images and files | `_images/`, `_appdata/_upload_files/` | A shared folder (NFS, SMB, a Docker volume) mounted on every server, or a copy after each upload. |
| History (DAQ) | **Settings → DAQ storage** | Use the same database on every server, for example **PostgreSQL → Use the project's connection** (see [Settings](Settings.md#daq-storage-on-the-projects-connection)). With the default SQLite DAQ, each server keeps the history it recorded while it was active. |
| SMTP, other server settings | `_appdata/settings.js`, `mysettings.json` | Set them on every server (editor **Settings** of each server). |

### 5. Turn on high availability

On **each** server, give it a unique node name. Choose one way:

* **Editor**: **Settings → Availability**: **High availability** on, **Node name** `scada-a` (on B: `scada-b`),
  **Takeover time** 15 s, **Save**. The tab says which settings wait for a restart, and shows the environment
  variables that win over them.

  ![Settings → Availability](images/settings-availability.png)

* **settings.js** of the server:

    ```js
    ha: { enabled: true, node: 'scada-a', leaseSeconds: 15 },
    ```

* **Environment** (for a service or a container): `FUXA_HA_ENABLED=true` and `FUXA_HA_NODE=scada-a`.

Keep the same `leaseSeconds` on every server. A shorter time means a faster takeover, but a short database outage
then also moves the processing.

### 6. Restart both servers

Restart server A, then server B (service, container or `npm start`). Check the logs:

* server A: `ha: this server (scada-a) is now active`
* server B: `ha: this server (scada-b) is now standby, active: scada-a`

and the health checks (no authentication):

```bash
curl -i http://10.0.0.11:1881/api/ha/health   # 200 {"role":"active"}
curl -i http://10.0.0.12:1881/api/ha/health   # 503 {"role":"standby"}
```

With a base path (`--basePath`, `BASE_PATH`), add it before `/api`. An administrator can also call
`GET /api/ha/status` on either server: it gives the node name, the role and the current owner of the lease.

If both servers say *active*, or *high availability needs the PostgreSQL project storage*, see
[Troubleshooting](#troubleshooting).

### 7. Put a load balancer in front

The users and the gateways must reach the **active** server. Use a load balancer that checks
`GET /api/ha/health` and sends the traffic only to the server that answers `200`. Example with HAProxy
(`/etc/haproxy/haproxy.cfg`):

```
defaults
    mode http
    timeout connect 5s
    timeout client  3m
    timeout server  3m
    timeout tunnel  1h          # WebSockets: views (socket.io) and gateways

frontend scada
    bind :80
    # bind :443 ssl crt /etc/haproxy/scada.pem
    default_backend bscada

backend bscada
    option httpchk
    http-check send meth GET uri /api/ha/health
    http-check expect status 200
    default-server inter 2s fall 2 rise 2 on-marked-down shutdown-sessions
    server scada-a 10.0.0.11:1881 check
    server scada-b 10.0.0.12:1881 check
```

* `on-marked-down shutdown-sessions` closes the open connections to a server that goes to standby, so the browsers
  reconnect at once, to the new active server.
* The WebSocket upgrades (`/socket.io/` for the views, `/gateway` for the gateways) need no extra rule in HAProxy.
  With nginx, pass `Upgrade` and `Connection` headers for both paths; open source nginx has no active health check,
  so use HAProxy, a cloud load balancer, or keepalived with a check script on `/api/ha/health`.
* Single sign-on (OpenID Connect): only the active server gets the requests, so no sticky sessions are needed.

The users open `http://<load balancer>/`. To edit on a standby server (to check it), open its own address.

### 8. Point the gateways at both servers

If the project uses [gateways](HowTo-Gateway.md), give each gateway every server URL, separated by commas:

```bash
FUXA_GATEWAY_SERVER=https://scada-a.example.com,https://scada-b.example.com
```

The gateways can also use the load balancer address alone. With the list, a standby server refuses them (close
code `4503 standby`) and they try the next URL at once. Their API key must exist on every server (step 4).

### 9. Test the takeover

Do it once before going live, while watching a view through the load balancer:

1. Stop the active server cleanly (`Ctrl+C`, `systemctl stop bscada`, `docker stop`). It releases the lease: server B
   logs `ha: this server (scada-b) is now active` within a third of the lease time (about 5 s), its health check
   answers `200`, and the load balancer moves the browsers to it. The view reconnects and shows live values again.
2. Start server A again: it stays on standby (`... is now standby, active: scada-b`). There is no move back; the
   active server keeps the lease until it stops.
3. Test a crash too: kill the active server (`kill -9`, power off the VM, or unplug its network). The other one takes
   over once the lease expires: within `leaseSeconds` (15 s by default).
4. Test a database outage: block PostgreSQL on the active server only (firewall rule). After about two thirds of the
   lease time it logs `ha: the lease could not be renewed in time`, goes to standby and stops processing; the other
   server takes over.

Values that changed during the takeover are not recorded (see [Limits](#limits)).

### Update the servers

Install the same commit on every server. To keep the outage short: back up the PostgreSQL database, update and
restart the standby server first, then stop the active one (the updated server takes over) and update it. Read the
CHANGELOG first: when a release says that every server must be stopped (for example for a store change), stop them
all, update, and start them again.

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| `ha: high availability needs the PostgreSQL project storage, it is off` | The server still uses SQLite. Do steps 2 and 3 on it. |
| Both servers are active | They have the same node name (`GET /api/ha/status` on each: `node`), so each renews the lease as its own: give each its own `ha.node` / `FUXA_HA_NODE`. Or they are not on the same project: check the database, the **schema** and `storage.project` of both (Project storage, **In use**). |
| `ha: lease claim failed: ...` | The server can't reach PostgreSQL or the user lacks rights on the schema. Check with `psql` from that server. |
| The load balancer sends the users to the standby server | The health check doesn't use `/api/ha/health` (or misses the base path), or it treats `503` as healthy. |
| A view shows no live values | It is connected to a standby server: open it through the load balancer. |
| Gateways connect, then disconnect over and over | Their only URL is a standby server: give them every server URL or the load balancer address. |
| A gateway is refused with `4401` | Its API key is missing on that server: copy `apikeys.fuxap.db` (step 4). |
| Users are asked to sign in again after the takeover | Server B doesn't use the users of the PostgreSQL store: check its Project storage (step 3). |
| History has gaps after each takeover | Expected for up to the lease time. History only on one server: use one DAQ database for all servers (step 4). |

## REST

| Request | Answer |
|---|---|
| `GET /api/ha/health` | No authentication. `200 { "role": "active" }` or `503 { "role": "standby" }`. With high availability off it always answers `200`. |
| `GET /api/ha/status` | Administrators. `{ enabled, node, role, projectId, owner, expiresAt }`: the role of this server and the current owner of the lease. |

## Limits

* **One active server per group.** The servers don't share the load; the standby servers only wait.
* **Live values stay on the active server.** A browser on a standby server gets no live values. Browsers reconnect after a failover, through the load balancer.
* **No backfill.** Values read while no server was active aren't recorded, so DAQ has a gap of up to the lease time.
* **The lease is for the open project.** When a server opens another project, it claims the lease of that project at once and releases the lease of the old one. Switching the open project on one server doesn't move the others: keep the same open project on every server of the group.
* **PostgreSQL itself** must be highly available on its own, for example with replication. bSCADA doesn't manage it.

To share the load instead of keeping standby servers, use the scaled mode: same store, all front servers active, the
devices spread over workers. It is switched on and back off with a restart and leaves the project data unchanged;
high availability is ignored while it is on. See [Scaling out](HowTo-Scaling.md#from-high-availability-to-scaled-mode-and-back).
