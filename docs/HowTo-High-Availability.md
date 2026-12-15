# High availability

You can run several FUXA-B main servers on one PostgreSQL project store. One of them is **active**: it reads the devices, records history and runs the alarms, scripts, scheduler and the projects in `runtimeProjects`. The others are on **standby**. They load the project, so they can serve the editor and the views, but they don't process it. If the active server stops or loses the database, a standby server takes over within the lease time (15 seconds by default).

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

## Setup

1. Put the project store in PostgreSQL (`storage.type: 'postgres'`, see [Settings](Settings.md#project-storage)) on every server, with the same database and schema, and the same open project.
2. Turn on high availability in `_appdata/settings.js` of each server:

```js
ha: {
    enabled: true,
    node: 'scada-a',        // unique name of this server; default <hostname>:<pid>
    leaseSeconds: 15        // takeover time
},
```

or with environment variables: `FUXA_HA_ENABLED=true FUXA_HA_NODE=scada-a npm start`,
or from the editor of each server: **Settings → Availability** (high availability on, node name, takeover time,
**Save**, then restart that server). The tab shows the environment variables that override it.

With the SQLite store, high availability stays off and the server logs a warning.

3. Give the gateways every server URL, separated by commas (see [Gateways](HowTo-Gateway.md)):

```bash
FUXA_GATEWAY_SERVER=https://scada-a.example.com,https://scada-b.example.com
```

4. Point the browsers at the active server: put a load balancer or a reverse proxy in front of the servers, with a health check on `GET /api/ha/health`.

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
* **PostgreSQL itself** must be highly available on its own, for example with replication. FUXA-B doesn't manage it.

To share the load instead of keeping standby servers, use the scaled mode: same store, all front servers active, the
devices spread over workers. It is switched on and back off with a restart and leaves the project data unchanged;
high availability is ignored while it is on. See [Scaling out](HowTo-Scaling.md#from-high-availability-to-scaled-mode-and-back).
