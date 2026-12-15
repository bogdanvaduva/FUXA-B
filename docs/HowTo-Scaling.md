# Scaling out (scaled mode)

!!! note "Open project only"
    The scaled mode runs the **open project** (`storage.project`). The projects of `runtimeProjects`
    ([Several projects running at once](HowTo-Project-Runtimes.md)) are not run in scaled mode; this is logged at start.

One FUXA-B server carries about 30 000 tags (see [Scaling benchmarks](Scaling-Benchmarks.md)). For larger
projects the **scaled mode** spreads one project over several servers:

* **Front servers** serve the editor, the views, the sockets and the REST API. They are all active behind a load
  balancer and keep no state of their own.
* **Workers** read the devices, record the history, and run the alarms, notifications, scripts and schedulers.

The servers share the live values and the commands over **Redis Streams** and coordinate through the
**PostgreSQL project store**.

## Requirements

* The project store on PostgreSQL (`storage.type: 'postgres'`, see [Project storage migration](storage-migration.md)).
* A Redis server (6.2 or later) that every FUXA-B server can reach, or Redis Sentinel.

## Settings

In `_appdata/settings.js` (or `mysettings.json`) of every server:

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
  `password`; `tls: true` for a TLS connection; `prefix` of every key (several FUXA-B installations can share
  one Redis with different prefixes). The URL is logged without its password.

High availability (`ha.enabled`, [High availability](HowTo-High-Availability.md)) is not used in scaled mode: it
is logged and ignored, because the front servers are all active and the workers share the processing.

## Start

At start, a server in scaled mode checks that the project store is PostgreSQL and that Redis answers within
10 seconds. While a check fails the error is logged once, the server serves the editor and the API but processes
nothing (no devices, alarms, scripts or schedulers), and it checks again every 10 seconds. Once the checks pass,
processing starts without a restart.

## Load balancer

The load balancer sends the users to any front server. Its health check is `GET /api/ha/health` (no
authentication):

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

`GET /api/scale/status` (administrator) lists the servers of the store with their role, version and last
heartbeat, and whether their shared settings differ from the coordinator's (`settingsDiffer`; secrets are not
compared). It also gives the coordinator, the shards with their holder and epoch, and the project leases. A server
counts as alive when it wrote a heartbeat within 3 × `heartbeatMs`; a server that stops cleanly removes itself from
the list. `GET /api/scale/health` gives the counters of the server it is asked on.

## Status

| Part | State |
|---|---|
| Settings, start checks, health check (stage 2) | Done |
| Values and commands over Redis, front servers without devices (stage 2) | Done |
| Workers sharing the devices, coordinator, takeover (stage 3) | Done |
| Alarms, scripts and schedulers per project (stage 4) | Done |
| Load measurements of the scaled mode on several machines | Not yet (see the verify report of spec 021) |

The design and its verification are in `docs/specs/021-horizontal-scaling`.
