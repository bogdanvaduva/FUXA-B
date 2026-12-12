# Architecture and roadmap

FUXA-B is moving from a single-user HMI toward a real **SCADA**:

* one **main server** holds the projects, and several users open them at the same time;
* backend-only **gateways** read the devices of the plant and forward the values to the main server.

This page describes the target architecture, what works today and the planned phases.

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
* **Gateways.** A gateway is FUXA-B started with the role `gateway`: no web server, no editor. It gets the list of its devices from the main server, reads them, sends the current values and carries out the writes. It opens the connection itself, so the plant network needs no open inbound port. A device has exactly one reader: the gateway named in the device, or the main server when it has none. See [Gateways](HowTo-Gateway.md).
* **Browsers.** Each user works on a project. Values, alarms and edits reach only the users of that project.

### Gateways and FuxaRemote

Both spread the device polling over several machines:

| | Gateway | [FuxaRemote](HowTo-Remote-FUXA.md) |
|---|---|---|
| Where the configuration is | On the main server, in the project | On each edge FUXA, edited there |
| Edge user interface | None (backend only) | Full FUXA with editor and views |
| Connection | The gateway connects to the main server | The central FUXA connects to the edge |
| Inbound port on the edge | Not needed | Needed |
| Tags | Every tag of the assigned devices | The tags you choose to mirror |

Use a gateway for centrally managed plants. Use FuxaRemote when each edge site needs its own local HMI.

## Roadmap

| Phase | Content | Status |
|---|---|---|
| 1 | **Gateway MVP**: gateway role, gateway hub, proxy driver on the main server, read and write, several projects per gateway, `GET /api/gateways` | Done |
| 2 | **Socket rooms per project**: socket.io clients join the room of their project, so values, alarms and change notifications go only to the users of that project (`project-access`, `GET /api/live/connections`) | Done |
| 3 | **Project runtime**: the runtime singletons (devices, alarms, scripts, DAQ) move into one runtime per project, so a main server runs several projects at once and gateway values of every project are used | Planned |
| 4 | **Editing together**: a revision on each project section, so a save based on an old revision is refused instead of overwriting, and presence (who is editing which view) | Planned |
| 5 | **High availability**: several main servers on one PostgreSQL store, gateways configured with several server URLs that fail over, and one owner per device or project so values aren't processed twice | Planned |

### Limits of phase 1

* **Only the active project's values are used.** The main server runs one project at a time (`settings.storage.project`). A gateway reads the devices of every project, but only the active project uses their values. Phase 3 removes this limit.
* **No backfill.** Values read while the gateway is offline are not sent later, so DAQ has a gap.
* **No scale scripts on gateways.** Tag scale scripts don't run on a gateway.
* **API keys aren't tied to gateway ids.** Any valid API key is accepted for any gateway id.

Details are in [Gateways](HowTo-Gateway.md#limits-phase-1).
