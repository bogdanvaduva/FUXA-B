# Architecture and roadmap

bSCADA is moving from a single-user HMI toward a real **SCADA**:

* one **main server** holds the projects, and several users open them at the same time;
* backend-only **gateways** read the devices of the plant and forward the values to the main server.

This page describes the target architecture, what works today and the planned phases. What each part does is in
[What each component does](Components.md), and complete setups in [Setup scenarios](Setup-Scenarios.md).

## Target architecture

```
                        browsers (editor, views)   several users, several projects
                                  │  https / socket.io
                                  ▼
            ┌──────────── main server(s) ─────────────┐
            │ projects, editor, views, users, roles    │
            │ DAQ, alarms, scripts, scheduler, reports │
            │ gateway hub  (<basePath>/gateway)        │
            └───────┬──────────────────────┬──────────┘
                    │ SQL                   │ wss, opened by the gateway
                    ▼                       ▼
     project store (SQLite or       gateway 'plant-1'   gateway 'plant-2'   ...
     PostgreSQL, all projects)            │                   │
                                     PLC / Modbus /      OPC UA / MQTT /
                                     S7 (plant network)  BACnet ...
```

* **Main server.** It is the single source of truth for every project in the store. It serves the editor and views, and it runs DAQ, alarms, scripts, the scheduler and reports.
* **Project store.** All projects live in one SQLite file or one PostgreSQL schema (see [Project storage schema](storage-schema.md)). Several main servers on the same PostgreSQL store stay in sync through `LISTEN`/`NOTIFY` (see [Project storage migration](storage-migration.md)).
* **Gateways.** A gateway is bSCADA started with the role `gateway`: no web server, no editor. It gets the list of its devices from the main server, reads them, sends the current values and carries out the writes. It opens the connection itself, so the plant network needs no open inbound port. A device has exactly one reader: the gateway named in the device, or the main server when it has none. Values read while disconnected are backfilled into DAQ on reconnection (a resent sample is stored once), tag scale scripts run on the gateway, the plugins its devices need come from the main server (or from a local list, a registry mirror or offline bundles on the gateway, installed again until they are there), and an API key can be bound to one gateway id. See [Gateways](HowTo-Gateway.md).
* **Browsers.** Each user works on a project. Values, alarms and edits reach only the users of that project.

### Gateways and FuxaRemote

Both spread the device polling over several machines:

| | Gateway | [FuxaRemote](HowTo-Remote-FUXA.md) |
|---|---|---|
| Where the configuration is | On the main server, in the project | On each edge bSCADA, edited there |
| Edge user interface | None (backend only) | Full bSCADA with editor and views |
| Connection | The gateway connects to the main server | The central bSCADA connects to the edge |
| Inbound port on the edge | Not needed | Needed |
| Tags | Every tag of the assigned devices | The tags you choose to mirror |

Use a gateway for centrally managed plants. Use FuxaRemote when each edge site needs its own local HMI.

## Roadmap

| Phase | Content | Status |
|---|---|---|
| 1 | **Gateway MVP**: gateway role, gateway hub, proxy driver on the main server, read and write, several projects per gateway, `GET /api/gateways` | Done |
| 2 | **Socket rooms per project**: socket.io clients join the room of their project, so values, alarms and change notifications go only to the users of that project (`project-access`, `GET /api/live/connections`) | Done |
| 3 | **Project runtime**: devices and DAQ run per project, so a main server runs several projects at once (`runtimeProjects`, views with `?project=<name>`, `GET /api/runtimes`) and gateway values of every running project are used. Alarms, scripts, scheduler, recipes and reports stay with the open project | Done |
| 4 | **Editing together**: a revision on each project item, so a save based on an old revision is refused instead of overwriting (`GET /api/project/revisions`), and presence (who is editing which view, on every server of the store). See [Editing together](HowTo-Editing-Together.md) | Done |
| 5 | **High availability**: several main servers on one PostgreSQL store, one active (a lease in the store) and the others on standby that take over; gateways configured with several server URLs fail over to the active one, and `GET /api/ha/health` steers a load balancer. See [High availability](HowTo-High-Availability.md) | Done |
| 6 | **Horizontal scaling** (spec 021, target 100 000 tags in one project): stage 1 makes one server carry more (values only to the views subscribed to them, grouped every 100 ms; history in batches; alarms checked on change; `GET /api/scale/health`; load test `npm run loadtest`, see [Scaling benchmarks](Scaling-Benchmarks.md)). Alarms, scripts and scheduler run for every running project (stage 4). Stages 2 and 3: the scaled mode, front servers and workers of one project sharing the values and commands over Redis Streams, the devices split into shards held by leases with fencing, a coordinator and a project worker, see [Scaling out](HowTo-Scaling.md). Load measurement on several machines is still to do | Done (open project; not yet measured on a cluster) |

### Gateway limits

* **Only the values of running projects are used.** A gateway reads the devices of every project, but only the projects that run on the main server use their values: the open project and the ones in `runtimeProjects` (phase 3, see [Several projects running at once](HowTo-Project-Runtimes.md)).
* **Backfill is bounded.** Values read while a gateway is disconnected are buffered (default 10000 samples, persisted in a local file so a restart keeps them) and written to DAQ on reconnection; the oldest samples are dropped beyond the bound. A sample sent again after a lost confirmation, a main server restart or a failover is stored once (checked against DAQ).
* **Some system functions don't exist on gateways.** Scale scripts run on the gateway (with the device-backed `$getTag`/`$setTag` family against its local devices), but the main-server-only functions (`$setView`, `$sendMessage`, alarms, `$getHistoricalTags`, tag DAQ settings) are unavailable there.
* **API keys can be bound to a gateway id.** A key with the optional `gateway` field is accepted only for that gateway's connection and is refused on the REST API; unbound keys work for any gateway (legacy behavior).

Details are in [Gateways](HowTo-Gateway.md).

### Limits of phase 3

* **Recipes and reports run only for the open project.** Every running project checks its own alarms, sends its notifications, runs its scripts and its schedulers, with its alarm state and history and its schedulers stored under it (spec 021 stage 4); the views and the REST API reach them with `?project=<name>`.
* **The editor works on the open project.** The views of the other running projects are opened with `?project=<name>`.
