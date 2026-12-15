# Scaling out (scaled mode)

!!! warning "In progress"
    The scaled mode (spec 021) is being built. This page describes what is available now; the parts
    still missing are listed under [Status](#status). Until it is complete, keep `scale.enabled` off in production.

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

## Status

| Part | State |
|---|---|
| Settings, start checks, health check (stage 2) | Done |
| Values and commands over Redis, front servers without devices (stage 2) | Not yet |
| Workers sharing the devices, coordinator, takeover (stage 3) | Not yet |

Follow the progress in `docs/specs/021-horizontal-scaling/tasks.md`.
