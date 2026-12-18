# Scaling out (scaled mode)

!!! note "Open project only"
    The scaled mode runs the **open project** (`storage.project`). The projects of `runtimeProjects`
    ([Several projects running at once](HowTo-Project-Runtimes.md)) are not run in scaled mode; this is logged at start.

One bSCADA server carries about 30 000 tags (see [Scaling benchmarks](Scaling-Benchmarks.md)). For larger
projects the **scaled mode** spreads one project over several servers:

* **Front servers** serve the editor, the views, the sockets and the REST API. They are all active behind a load
  balancer and keep no state of their own.
* **Workers** read the devices, record the history, and run the alarms, notifications, scripts and schedulers.

The servers share the live values and the commands over **Redis Streams** and coordinate through the
**PostgreSQL project store**.

## Requirements

* The project store on PostgreSQL (`storage.type: 'postgres'`, see [Project storage migration](storage-migration.md)).
* A Redis server (6.2 or later) that every bSCADA server can reach, or Redis Sentinel.

## Set up a cluster, step by step

This example builds the cluster below. The names and addresses are examples; replace them with yours.

```
                    users, gateways
                          │
              HAProxy (sticky, GET /api/ha/health)
              ┌───────────┴───────────┐
     front-1 10.0.0.11        front-2 10.0.0.12      editor, views, API, gateway hub
              └─────┬───────────┬─────┘
          Redis 10.0.0.30   PostgreSQL 10.0.0.20     values and commands / project, leases, history
              ┌─────┴───────────┴─────┐
     worker-1 10.0.0.21       worker-2 10.0.0.22     devices, history, alarms, scripts, schedulers
```

A smaller cluster also works: two servers with the role `both` (each one is a front and a worker) behind the load
balancer. Start with that when you don't need to separate the views from the devices.

### Before you start

* **Same bSCADA commit on every server** (Node 22). `GET /api/version` on each server gives its version.
* **Every server reaches PostgreSQL and Redis.** The workers also reach the devices (or the gateways reach the
  fronts). The fronts don't talk to the devices.
* **A unique node name** for each server: `front-1`, `front-2`, `worker-1`, `worker-2`.
* **Measure first.** One server carries about 30 000 tags; below that, [high availability](HowTo-High-Availability.md)
  is simpler. The scaled mode is not yet measured under load on several machines (see [Status](#status)).

### 1. PostgreSQL: put the project in the shared store

Do steps 1 to 3 of [High availability › Setup](HowTo-High-Availability.md#setup-step-by-step) with front-1 as
"server A" and every other server as "server B": create the database, move the project to PostgreSQL from front-1,
then make each other server **use the project in storage** (never "Switch and copy project" on them). Every server
must show the same database, schema and project in **Project storage → In use**.

The scaled mode creates its own tables at start (`fuxa_nodes`, `fuxa_shard_lease`, `fuxa_shard_assignment`, and the
lease table `fuxa_ha_lease`).

### 2. Redis

Install Redis 6.2 or later on a machine every server reaches (or use a managed Redis, or Redis Sentinel for a Redis
that survives the loss of a machine). In `redis.conf`, set at least:

```
bind 10.0.0.30
requirepass change-me-too
```

Check from each bSCADA server: `redis-cli -h 10.0.0.30 -a change-me-too ping` answers `PONG`.

bSCADA uses the keys that start with the **key prefix** (`fuxa` by default) and caps its streams at the stream
lengths of the settings; several clusters can share one Redis with different prefixes.

### 3. Shared history and files

The workers write the history; the fronts read it for the charts and reports. So the DAQ storage must be **one
database for all the servers**: on every server, **Settings → DAQ storage → PostgreSQL → Use the project's
connection** (see [Settings](Settings.md#daq-storage-on-the-projects-connection)), or the same InfluxDB / QuestDB /
TDengine. With the default SQLite DAQ each worker keeps its own file and the views see only part of the history.

As with high availability, make these the same on every **front** (they serve the editor, the views and the gateway
hub):

* the API keys: create them on front-1, then copy `server/_appdata/apikeys.fuxap.db` to the other fronts (stopped);
* the uploaded images and files (`server/_images/`, `server/_appdata/_upload_files/`): a shared folder, or a copy.

### 4. Set the scaled mode on every server

The part that must be **the same on every server**: Redis, the key prefix, the timing and the stream lengths. The
part that **differs**: the role and the node name.

Put the shared part in `server/_appdata/settings.js` of every server (copy the same block everywhere):

```js
scale: {
    enabled: true,
    role: 'both',                                   // overridden per server below
    node: '',                                       // overridden per server below
    redis: { url: 'redis://10.0.0.30:6379', password: 'change-me-too', prefix: 'fuxa' },
    heartbeatMs: 2000,
    commandTimeoutMs: 5000,
    shardLeaseSeconds: 15,
    rebalanceMinIntervalSec: 60,
    streamMaxLen: { values: 100000, events: 10000, commands: 10000 }
},
```

Then give each server its role and name with the environment (service file, container), which wins over the file:

| Server | Environment |
|---|---|
| front-1 | `FUXA_ROLE=front FUXA_NODE=front-1` |
| front-2 | `FUXA_ROLE=front FUXA_NODE=front-2` |
| worker-1 | `FUXA_ROLE=worker FUXA_NODE=worker-1` |
| worker-2 | `FUXA_ROLE=worker FUXA_NODE=worker-2` |

For example with systemd, in `/etc/systemd/system/bscada.service` of worker-1:

```ini
[Service]
WorkingDirectory=/opt/bscada/server
Environment=FUXA_ROLE=worker
Environment=FUXA_NODE=worker-1
ExecStart=/usr/bin/node main.js
Restart=always
```

You can also set a front from the editor (**Settings → Scaling**: Scaled mode on, Role, Node name, Redis, **Test
Redis**, **Save**; see [From the editor](#from-the-editor)). A worker serves no editor, so set it in `settings.js` or
with the environment. `ha.enabled` is ignored in scaled mode: you can leave it.

### 5. Start the servers

Start them in any order: the workers first is a good habit, so the devices run before the users come. A server
that can't reach PostgreSQL or Redis yet waits and checks again every 10 seconds; no need to restart it.

The logs show the cluster forming:

| Log line | Where |
|---|---|
| `scale: node worker-1 (worker) runs project '<name>' (<id>)` | every server, at start |
| `scale bus: Redis connected` | every server |
| `scale: this node is the coordinator` | one worker |
| `scale: shards assigned (...)` | the coordinator, when it spreads the devices |
| `scale: shard d:<device id> started here (1 device(s))` | the worker that reads that device |
| `scale: this node runs the alarms, scripts and scheduler of project <id>` | one worker, the project worker |
| `scale: <reason>; nothing is processed, checked again every 10 s` | a server whose start checks fail |

### 6. Check the cluster

The health check of each server (no authentication):

```bash
curl -i http://10.0.0.11:1881/api/ha/health   # front:  200 {"role":"front","node":"front-1","ready":true}
curl -i http://10.0.0.21:1881/api/ha/health   # worker: 503 {"role":"worker","node":"worker-1",...}
```

The worker's `503` is expected: it tells the load balancer not to send users there.

The cluster status, as an administrator (an API key in `x-api-key`, or the editor's token in `x-access-token`):

```bash
curl -s -H 'x-api-key: <api key>' http://10.0.0.11:1881/api/scale/status
```

Check in the answer that:

* the four servers are listed in `nodes`, each with `alive: true` and `settingsDiffer: false`;
* `coordinator` names a worker;
* every device shard (`d:<id>`) and every gateway shard (`gw:<id>`) in `shards` has an `owner`, spread over the
  workers;
* `projectLeases` has an `owner`: the project worker.

Then open a view through front-1 and through front-2: both show the live values.

### 7. Load balancer

Send the users to the fronts only, with the health check, and keep each browser on the same front (**sticky
sessions**): the views connect with socket.io, which starts with HTTP requests before it moves to a WebSocket, and
those requests must reach the same server; the single sign-on login also needs it. Example with HAProxy:

```
defaults
    mode http
    timeout connect 5s
    timeout client  3m
    timeout server  3m
    timeout tunnel  1h          # WebSockets: views and gateways

frontend scada
    bind :80
    # bind :443 ssl crt /etc/haproxy/scada.pem
    default_backend bscada_fronts

backend bscada_fronts
    balance roundrobin
    cookie BSCADASRV insert indirect nocache
    option httpchk
    http-check send meth GET uri /api/ha/health
    http-check expect status 200
    default-server inter 2s fall 2 rise 2
    server front-1 10.0.0.11:1881 check cookie front-1
    server front-2 10.0.0.12:1881 check cookie front-2
```

Without a cookie, `balance source` (by client address) also keeps a browser on one front. The workers are not in the
load balancer.

### 8. Gateways

Point the [gateways](HowTo-Gateway.md) at the load balancer (`FUXA_GATEWAY_SERVER=https://scada.example.com`) or at
the list of fronts (`https://front-1...,https://front-2...`). The front a gateway is connected to forwards its values
to the worker that holds the gateway's shard. Their API key must exist on every front (step 3).

### 9. Test the failures

Do it once before going live, with a view open through the load balancer:

| Test | What should happen |
|---|---|
| Stop a worker cleanly (`systemctl stop bscada`) | It releases its shards and leaves the node list; the coordinator gives its devices to the other worker within a few seconds (log `shard ... started here` there). If it was the coordinator or the project worker, another worker takes that role. |
| Kill a worker (`kill -9`, power off) | Its devices move once its leases expire: within `shardLeaseSeconds` (15 s). The alarms, scripts and schedulers move once the project lease expires. |
| Stop a front | The load balancer marks it down; its browsers and gateways reconnect to the other front. The devices are not affected. |
| Stop Redis | The views get no live values and the writes from the views fail with an error, but the workers keep reading the devices and recording the history. When Redis is back, the live values come back without a restart. |
| Cut a worker from PostgreSQL | After `shardLeaseSeconds − 2` s it stops its devices by itself (fencing); another worker takes them over. |

### Add or remove a worker

* **Add**: install it as in steps 1, 3 and 4 with a new node name, and start it. The coordinator gives it devices at
  the next rebalance, at most every `rebalanceMinIntervalSec` (60 s) per shard, keeping the load within ±20 %.
* **Remove**: stop it cleanly; its devices go to the others. Remove it from your service manager.
* **Add a front**: install it as in steps 1, 3 and 4 with the role `front`, and add it to the load balancer.

### Update the cluster

Install the same commit on every server, and back up the PostgreSQL database first. Update one server at a time:
stop it, update it, start it, and wait until `GET /api/scale/status` shows it alive again before the next one.
Check with `GET /api/version` on each server that the versions match at the end. Read the CHANGELOG first: when a release says that every server must be
stopped, stop them all, update, and start them again.

### Try it on one machine with Docker

To try the scaled mode before installing it on several machines, build the image from this repository
(`docker build -t bscada .` in the checkout) and create, next to a `compose.yml`, the file `cluster/settings.js`:

```js
module.exports = {
    storage: {
        type: 'postgres',
        postgres: { host: 'postgres', port: 5432, database: 'fuxa', schema: 'fuxa', user: 'fuxa', password: 'fuxa' }
    },
    scale: {
        enabled: true,
        redis: { url: 'redis://redis:6379', prefix: 'fuxa' }
    }
};
```

and `compose.yml`:

```yaml
x-bscada: &bscada
  image: bscada
  restart: unless-stopped
  depends_on:
    postgres: { condition: service_healthy }
    redis: { condition: service_started }

services:
  postgres:
    image: postgres:16-alpine
    environment: { POSTGRES_USER: fuxa, POSTGRES_PASSWORD: fuxa, POSTGRES_DB: fuxa }
    healthcheck: { test: ['CMD', 'pg_isready', '-U', 'fuxa'], interval: 2s, retries: 30 }
    volumes: [pgdata:/var/lib/postgresql/data]
  redis:
    image: redis:7-alpine
  front-1:
    <<: *bscada
    environment: { FUXA_ROLE: front, FUXA_NODE: front-1 }
    ports: ['1881:1881']
    volumes: ['./cluster/settings.js:/usr/src/app/FUXA/server/_appdata/settings.js:ro', 'front1:/usr/src/app/FUXA/server/_appdata']
  front-2:
    <<: *bscada
    environment: { FUXA_ROLE: front, FUXA_NODE: front-2 }
    ports: ['1882:1881']
    volumes: ['./cluster/settings.js:/usr/src/app/FUXA/server/_appdata/settings.js:ro', 'front2:/usr/src/app/FUXA/server/_appdata']
  worker-1:
    <<: *bscada
    environment: { FUXA_ROLE: worker, FUXA_NODE: worker-1 }
    volumes: ['./cluster/settings.js:/usr/src/app/FUXA/server/_appdata/settings.js:ro', 'worker1:/usr/src/app/FUXA/server/_appdata']
  worker-2:
    <<: *bscada
    environment: { FUXA_ROLE: worker, FUXA_NODE: worker-2 }
    volumes: ['./cluster/settings.js:/usr/src/app/FUXA/server/_appdata/settings.js:ro', 'worker2:/usr/src/app/FUXA/server/_appdata']

volumes: { pgdata: {}, front1: {}, front2: {}, worker1: {}, worker2: {} }
```

`docker compose up -d`, then open `http://localhost:1881` (front-1) and `http://localhost:1882` (front-2), sign in
with `admin` / `123456` and change the password. Add a device that the containers can reach and watch
`docker compose logs -f worker-1 worker-2` to see which worker reads it; `docker compose stop worker-1` shows the
takeover. This is a trial setup: no load balancer, no passwords worth the name, everything on one machine.

## Settings

Set them on every server, either from the editor (below) or in `_appdata/settings.js`. Values saved from the
editor are kept in `_appdata/mysettings.json` and win over `settings.js`.

### From the editor

An administrator opens **Edit Project → Settings → Scaling** on the server to set up. The tab shows:

* **In use on this server**: whether the scaled mode runs, the role, the node name and the start-check state; while
  the server waits, the reason (for example *Redis is not reachable* or *scaled mode needs the PostgreSQL project
  storage*).
* **Restart needed**: the saved settings that differ from those in use, listed by name (for example
  `scale.role, scale.redis.url`). They apply at the next start of the server (service, container or
  `npm start`); bSCADA doesn't restart itself.
* **Set by the environment**: when `FUXA_ROLE`, `FUXA_NODE` or `FUXA_HA_NODE` is set, the role and node this
  server will really use, whatever is saved.
* A warning when the scaled mode is on and the project storage isn't PostgreSQL.

The fields: **Scaled mode**, **Role**, **Node name** (empty: the default below); **Redis** as an **Address**
(`redis://host:port`, `rediss://host:port` for TLS) or a **Sentinel** list (`host:port, host:port`) with the
**Master name** and an optional **Sentinel password**; **Password**, **TLS**, **Key prefix**; **Cluster timing and
streams** (heartbeat, command time limit, shard lease, minimum rebalance interval, the three stream lengths); **Live
values and history** (the live-value window and the history queue, see [Settings](Settings.md)).

![Settings → Scaling](images/settings-scaling.png)

* **Test Redis** sends one PING to the Redis in the form (with the saved password when the field is empty) and shows
  the time taken, or the error (for example `connect ECONNREFUSED 10.0.0.5:6379`). Nothing is saved.
* **Save** checks the values (the field in error is marked; see the limits below) and saves them for this server.
  The dialog's **OK** doesn't send or change them.
* **Passwords** never reach the browser: the field shows *(saved)* when one is saved. An empty field keeps the
  saved password, **Clear** removes it. A password written in the address isn't accepted from the editor: use the
  Password field (an address with a password in `settings.js` still works, and is moved to the Password field
  on the first save).
* The **live-value window** applies at once; everything else at the next start.

Limits checked on Save (and by `POST /api/scale/settings`):

| Setting | Allowed |
|---|---|
| Node name | up to 128 characters |
| Address | `redis://` or `rediss://` with a host, no password in it |
| Sentinels | 1 to 16 `host:port` entries, with a master name |
| Key prefix | 1 to 64 letters, digits or `_ . : -` |
| Heartbeat | 250 – 60 000 ms |
| Command time limit | 100 – 120 000 ms |
| Shard lease | 3 – 600 s, and at least 2 s + two heartbeats |
| Minimum rebalance interval | 0 – 86 400 s |
| Stream lengths | 1 000 – 10 000 000 entries |
| Live-value window | 0 – 5 000 ms |
| History queue bound | 1 000 – 10 000 000 samples |
| History flush | 50 – 60 000 ms |
| History batch size | 1 – 100 000 samples |

Each server keeps its own settings. **Redis, the key prefix, the timing and the stream lengths must be the same on
every server of the cluster**; the role and the node name differ. A worker serves no editor (its API answers 503),
so set a worker in its `settings.js` or with the environment, or set it from the editor before you switch it to
the worker role. The routes are `GET` / `POST /api/scale/settings` and `POST /api/scale/test-redis` (administrators;
see [spec 022](specs/022-scaling-settings-editor/design.md)).

### In settings.js

In `_appdata/settings.js` of every server:

```js
scale: {
    enabled: true,
    role: 'both',                       // 'front', 'worker' or 'both'; env FUXA_ROLE
    node: '',                           // unique name of this server; env FUXA_NODE
    redis: { url: 'redis://redis:6379', sentinels: null, name: 'mymaster', password: '', tls: false, prefix: 'fuxa' },
    heartbeatMs: 2000,
    commandTimeoutMs: 5000,
    shardLeaseSeconds: 15,
    rebalanceMinIntervalSec: 60,
    streamMaxLen: { values: 100000, events: 10000, commands: 10000 }
}
```

* **role**: `front` serves views and the API, `worker` processes the project, `both` does both. The environment
  variable `FUXA_ROLE=front|worker|both` wins over the setting, and is read only when `scale.enabled` is true
  (otherwise it is logged and ignored). `FUXA_ROLE=gateway` keeps its meaning (see [Gateways](HowTo-Gateway.md)).
* **node**: the name of this server, unique among the servers of the store: `FUXA_NODE`, else `scale.node`, else
  the high availability node (`FUXA_HA_NODE`, `ha.node`), else `<hostname>:<port>`.
* **redis**: `url` (`redis://[user:password@]host:port`), or `sentinels: [{ host, port }]` with the master `name`;
  `password`; `tls: true` for a TLS connection; `prefix` of every key (several bSCADA installations can share
  one Redis with different prefixes). The URL is logged without its password.

High availability (`ha.enabled`, [High availability](HowTo-High-Availability.md)) is not used in scaled mode: it
is logged and ignored, because the front servers are all active and the workers share the processing.

## Start

At start, a server in scaled mode checks that the project store is PostgreSQL and that Redis answers within
10 seconds. While a check fails the error is logged once, the server serves the editor and the API but processes
nothing (no devices, alarms, scripts or schedulers), and it checks again every 10 seconds. Once the checks pass,
processing starts without a restart.

## Load balancer

The load balancer sends the users to any front server, and keeps each browser on the same front (sticky sessions,
see [step 7](#7-load-balancer)). Its health check is `GET /api/ha/health` (no authentication):

| Server | Answer |
|---|---|
| `front` or `both`, checks passed | 200 `{ role, node, ready: true }` |
| `worker`, or checks failing | 503 `{ role, node, ready }` |

## Roles and shards

A server with the role `worker` (or `both`) takes part in the processing:

* The devices are split into **shards**: one shard per device the servers read themselves, and one shard per
  [gateway](HowTo-Gateway.md) (all the devices of that gateway). A worker reads only the devices of the shards it holds, and writes their
  history directly to the DAQ storage (not through Redis), so a Redis outage does not stop the history.
* A shard is held through a **lease** in the PostgreSQL project store (`fuxa_shard_lease`), renewed every
  `shardLeaseSeconds / 3`. A worker that could not renew its leases for `shardLeaseSeconds − 2` seconds stops
  those devices by itself (fencing), so two workers never read the same device. Every claim increases the lease
  epoch.
* One worker is the **coordinator** (a lease of its own). It assigns the shards to the alive workers, weighted by
  their number of tags, keeping the spread within ±20 % with the fewest moves; a shard is not moved more often than
  every `rebalanceMinIntervalSec`. When a worker stops or dies, its shards go to the others once its leases expire
  (at most `shardLeaseSeconds`). A new worker gets shards at the next rebalance.
* One worker is the **project worker**: it holds the project lease (table `fuxa_ha_lease`, the one of
  [High availability](HowTo-High-Availability.md)). It runs the alarms, notifications, scripts and schedulers of
  the project, with the values of all the workers from Redis. When it dies another worker
  takes over once the lease expires.

The workers publish the values and the device statuses on Redis; the front servers send them to the views that
show them. Writes, browse, alarm acknowledgements and script runs from a front go to the worker that holds the
device or the project as **commands** with a deadline of `commandTimeoutMs`; when that worker doesn't answer, the
request fails with an error instead of waiting.

A worker-only server serves no views and no API: the REST API answers 503 except `/api/ha/health`,
`/api/scale/*` and `/api/version`, and its sockets are disconnected.

## Gateways

The [gateways](HowTo-Gateway.md) connect to the front servers through the load balancer, as before. The front a
gateway is connected to forwards its values and events to the worker that holds the shard of that gateway, and the
writes and browse requests of that worker reach the gateway through the same front. When the front stops, the
gateway reconnects to another one; it stays connected while its shard moves between workers.

## Project changes

A change saved in the editor (or by another server of the store) reaches every server: each worker starts and
stops the devices of its shards, the coordinator assigns the new devices, and the front servers update their views.

## From high availability to scaled mode and back

The scaled mode uses the same PostgreSQL project store and only adds tables of its own (`fuxa_nodes`,
`fuxa_shard_lease`, `fuxa_shard_assignment`); the project data is not changed. To switch, stop the servers, set
`scale.enabled: true` with the Redis settings, and start them again (`ha.enabled` is then ignored). To go back,
set `scale.enabled: false` and `ha.enabled: true` and restart: the scale tables are no longer used.

## Status of the servers

`GET /api/scale/status` (administrator) lists the servers of the store with their role, start time, last
heartbeat and `alive`, and whether their shared settings differ from the coordinator's (`settingsDiffer`; secrets are not
compared). It also gives the coordinator, the shards with their holder and epoch, and the project leases. A server
counts as alive when it wrote a heartbeat within 3 × `heartbeatMs`; a server that stops cleanly removes itself from
the list. `GET /api/scale/health` gives the counters of the server it is asked on, and `GET /api/version` its version.

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| `scale: scaled mode needs the PostgreSQL project storage ...` | The server still uses SQLite: step 1. |
| `scale: Redis is not reachable ...`, **Test Redis** fails | Address, port, password, firewall, or `bind` of Redis: check with `redis-cli` from that server. |
| `scale: FUXA_ROLE=... is ignored, scaled mode is off` | `scale.enabled` is false on that server (or the editor saved it off in `mysettings.json`). |
| `GET /api/scale/status` lists fewer servers than expected | The missing ones use another Redis prefix, another database or schema, or the same node name as another server. |
| `scale: the shared settings of ... differ from the coordinator's` | Redis, the prefix, the timing or the stream lengths differ: make them the same on every server (step 4). |
| No coordinator, devices never start | No worker runs: at least one server needs the role `worker` or `both`. |
| A view loads but shows no values, or reconnects over and over | No sticky sessions on the load balancer (step 7), or the fronts don't reach Redis. |
| Writes from a view fail with a time-out | The worker that holds the device doesn't answer within `commandTimeoutMs`: check it is alive in the status. |
| Charts show only part of the history | The DAQ storage is not shared (step 3). |
| The REST API answers 503 on a server | It is a worker: use a front. |
| A gateway is refused with `4401` | Its API key is missing on that front: copy `apikeys.fuxap.db` (step 3). |

## Status

| Part | State |
|---|---|
| Settings, start checks, health check (stage 2) | Done |
| Values and commands over Redis, front servers without devices (stage 2) | Done |
| Workers sharing the devices, coordinator, takeover (stage 3) | Done |
| Alarms, scripts and schedulers per project (stage 4) | Done |
| Load measurements of the scaled mode on several machines | Not yet (see the verify report of spec 021) |

The design and its verification are in `docs/specs/021-horizontal-scaling`.
