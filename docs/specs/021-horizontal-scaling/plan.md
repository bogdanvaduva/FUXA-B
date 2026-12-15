# Plan 021: Horizontal scaling

| | |
|---|---|
| Status | Approved 2026-12-15 (with the 8 ADRs; PRD FR-15, AC-11 and 7.2 updated for ADR-008) |
| PRD | [prd.md](prd.md) (approved 2026-12-15) |
| Delivery order | Stage 1 → stage 4 → stage 2 → stage 3 (PRD section 7.3) |

## Architecture

### Without scaled mode (stages 1 and 4)

```
  devices / gateway proxies ──device-value:changed──► runtime events
        │                                                 │
        │ DaqNode.addDaqValues                            ├─► value dispatcher (live) ──► views
        ▼                                                 │     tag → sockets index, 100 ms window,
  DAQ write queue ──batch / transaction──► DAQ backend    │     one 'device-values' batch per socket
                                                          ├─► alarms (per project, on change + timers)
                                                          └─► scripts, scheduler, notifications (per project)
```

One server, or an active/standby pair (spec 004), as today. What changes:

* **Value dispatcher** (`runtime/live/value-dispatcher.js`): keeps an index tag id → subscribed
  sockets (built when a view subscribes, filtered by the tag read permission of spec 012), and a
  per-socket pending map that is flushed every `valueWindowMs` (default 100) as **one**
  `device-values` message with the values of all devices (ADR-006). Window 0 = send at once.
  It replaces the per-event filtering in `sendDeviceValuesTo`, for the open project and the
  project runtimes.
* **DAQ write queue** (`runtime/storage/daq-queue.js`): `addDaqValues` decides what to store as
  today (`device-utils`), then puts the samples in a bounded queue per DAQ node. The queue is
  flushed by size or time through a new backend method `addDaqBatch(samples)`: one transaction
  (SQLite), one multi-row/`unnest` insert (PostgreSQL), one batch write (InfluxDB, QuestDB,
  TDengine). Full queue: oldest dropped and counted (PRD FR-6).
* **Alarms on change**: the alarm manager keeps an index tag → alarms and checks only the alarms
  of the changed tags; alarms with a running delay or timeout sit in a pending set checked by
  the timer. Same `alr.check()` logic, so the same results (PRD FR-7).
* **Metrics** (`runtime/metrics`): counters and histograms (values in/out, value delay, DAQ
  queue, dropped samples, event-loop delay from `perf_hooks.monitorEventLoopDelay`, sockets),
  read by `GET /api/scale/health` (admin).
* **Per-project managers (stage 4)**: alarms, notifications, scripts and the scheduler become
  factories with a project context, like devices and DAQ in phase 3 (ADR-007). A project
  runtime creates its own set; the open project keeps the module instances. Their socket events
  go to their project room (`live.emitToProject`). The scheduler store gets a project key.
* **Load test** (`tools/loadtest`): one process that plays simulated **gateways** (the existing
  gateway protocol, so no driver is needed and the hub, the proxy, DAQ and the dispatcher are
  all in the measured path) and simulated **views** (socket.io clients). A value carries its
  send time, so the delay is measured on one clock (ADR-005).

### Scaled mode (stages 2 and 3)

```
                 browsers                                gateways (plant network)
                    │ https / socket.io (sticky)            │ wss, opened by the gateway
                    ▼                                       ▼
   ┌──────── front servers (all active) ───────────────────────────┐
   │ editor, views, REST API, socket.io, gateway hub                │
   │ value dispatcher, bus devices (value cache + command client)   │
   └───────┬──────────────────────────────▲───────────────┬────────┘
           │ commands (write, browse,     │ values,       │ SQL: projects, users,
           │ gateway in)                  │ events        │ leases, nodes, NOTIFY
           ▼                              │               ▼
   ┌──────────────── Redis Streams (data plane) ──┐   PostgreSQL project store
   │ values · events · commands per worker ·      │   (control plane, ADR-001)
   │ replies per front · last values (hash)       │   fuxa_nodes, fuxa_shard_lease,
   └───────▲──────────────────────────────┬───────┘   fuxa_shard_assignment, fuxa_ha_lease
           │                              ▼               ▲
   ┌──────── workers ───────────────────────────────────────┴───────┐
   │ owned shards: devices / gateway proxies, scale scripts, DAQ     │──► DAQ backend (direct)
   │ project lease holder: alarms, notifications, scripts, scheduler │
   │ coordinator lease holder: shard assignment                      │
   └─────────────────────────────────────────────────────────────────┘
```

* **Roles** (`runtime/scale`): `scale.enabled` + `scale.role` (`front`, `worker`, `both`;
  `FUXA_ROLE` overrides). With scaled mode off, nothing here is loaded and spec 004 applies
  unchanged. With it on, the HA lease no longer chooses an active server; it is reused as the
  **project lease** of FR-25.
* **Control plane in PostgreSQL, data plane in Redis Streams** (ADR-001). PostgreSQL holds what
  must be consistent: node registry with health (`fuxa_nodes`), shard leases with fencing
  (`fuxa_shard_lease`), the assignment (`fuxa_shard_assignment`), project leases. Redis carries
  what is high-volume and short-lived: values, events, commands, replies, last values.
* **Shards** (ADR-002): the shard key is `(project, device)`, or `(project, gateway)` for the
  devices of one gateway. A worker reads, scales, stores and writes only the shards it holds the
  lease for; a worker that cannot renew stops them before its lease expires (same rule as
  spec 004). One worker holds the **coordinator** lease and writes the assignment (spread by
  tags, fewest moves, a device moved at most once per minute); workers release what is no
  longer theirs, then claim what is.
* **Values**: the owning worker publishes one stream entry per device batch to the project's
  value stream and updates the last-values hash. Every front server reads the whole stream (its
  views may subscribe to any tag) and feeds its value dispatcher. A front that starts or
  reconnects to Redis loads the last-values hash, then reads the stream from there.
* **Bus devices** (ADR-004): on a front server, and for the tags of other workers on the
  project-lease worker, `runtime.devices` is a facade with the same interface
  (`getTagValue`, `getDeviceValue`, `setTagValue`, browse, …): reads come from the value cache,
  writes and browse go as commands to the owning worker's stream with a deadline, and the reply
  comes back on the front's reply stream. Alarms, scripts and the REST API need no change.
  A worker ignores a command whose deadline has passed (never carried out later, FR-13).
* **Gateways**: they connect to any front server (URL list, spec 004). The hub forwards the
  gateway's messages as commands to the worker owning that gateway's shard, which runs the
  existing gateway proxy (backfill dedupe against DAQ unchanged). Writes and browse for a
  gateway go from the worker to the front holding its connection, found in `fuxa_nodes`.
* **Live channel bridge** (ADR-003): what the processing side sends to the views today through
  `runtime.live` (alarm status, device status, script console, `$setView`, …) is published as
  events on the project's event stream; each front server's live channel re-emits them to its
  own rooms with the existing rules. No socket.io adapter; values never go through socket.io
  between servers.
* **History** is written by the owning worker straight to the DAQ backend, never through Redis
  (ADR-008). A Redis outage therefore never loses history (stronger than FR-15 asks).
* **Redis outage** (FR-15): front servers mark the cached values bad quality and send that to
  the views, and commands fail at once; workers keep reading and storing; alarms on the project
  worker don't change state on bad-quality values. On reconnection, fronts reload the last
  values and resume reading the streams.
* **Load balancer**: socket.io connections need sticky sessions, or the WebSocket transport
  only; the REST API needs nothing. `GET /api/ha/health` answers 200 on every healthy front
  server in scaled mode.
* **Admin API**: `GET /api/scale/status` lists the nodes of the store (role, health, last seen)
  and the owner of each shard, from `fuxa_nodes` and `fuxa_shard_lease`.

### Components and where they live

| Component | Location | Stage |
|---|---|---|
| Load test | `tools/loadtest/` (`npm run loadtest` from `server/`) | 1 |
| Metrics, health API | `runtime/metrics/`, `api/scale/` | 1 |
| Value dispatcher | `runtime/live/value-dispatcher.js` + client `hmi.service.ts` | 1 |
| DAQ write queue, `addDaqBatch` per backend | `runtime/storage/daq-queue.js`, `storage/*` | 1 |
| Alarms on change | `runtime/alarms/` | 1 |
| Per-project alarms, notifications, scripts, scheduler | `runtime/alarms`, `notificator`, `scripts`, `scheduler`, `project-runtime/` | 4 |
| Roles, bus client (`ioredis`), streams, last values | `runtime/scale/` | 2 |
| Bus devices facade, command client and server | `runtime/scale/bus-devices.js`, `runtime/scale/commands.js` | 2 |
| Live bridge | `runtime/live/` + `runtime/scale/` | 2 |
| Node registry, shard leases, coordinator | `runtime/scale/` (tables in `prjstorage` PostgreSQL backend) | 3 |
| Gateway hub forwarding | `runtime/gateway/hub.js` | 3 |

## ADRs

* [ADR-001 Control plane in PostgreSQL, data plane in Redis Streams](adr/ADR-001-control-plane-pg-data-plane-redis.md)
* [ADR-002 Device (or gateway) as shard unit, leased, assigned by a coordinator](adr/ADR-002-device-shards-leased.md)
* [ADR-003 Own live bridge instead of a socket.io adapter](adr/ADR-003-live-bridge-not-socketio-adapter.md)
* [ADR-004 Bus devices facade with the devices interface](adr/ADR-004-bus-devices-facade.md)
* [ADR-005 Load test as simulated gateways and views in one process](adr/ADR-005-loadtest-simulated-gateways.md)
* [ADR-006 One batched `device-values` message per window](adr/ADR-006-batched-device-values.md)
* [ADR-007 Alarms, notifications, scripts and scheduler as per-project factories](adr/ADR-007-per-project-managers.md)
* [ADR-008 History written by the owner, never through the bus](adr/ADR-008-history-by-owner.md)
* [ADR-009 Schedulers in the project store](adr/ADR-009-schedulers-in-project-store.md) (added by the design, 2026-12-15)

## Risks

| Risk | Mitigation |
|---|---|
| The baseline is far below the targets and the cause is not where we expect | Stage 1 starts with the load test and a profile of the baseline; the order of the stage 1 changes follows the measurement. |
| Per-socket JSON encoding dominates with 200 views | Views with the same subscription and permission set share one encoded payload (grouping as in the restricted-tags path today); measured in stage 1. |
| Two workers read one device during a network split | Fencing by lease time on the database clock (spec 004 rule): a worker stops before its lease can expire; the load test checks it with simulated devices (AC-12). |
| Stage 4 changes the managers' singletons used all over the code (`runtime.alarmsMgr`, `runtime.scriptsMgr`) | The open project keeps the module instances with the same interface; only project runtimes get new instances. Tests with two running projects. |
| Scripts on the project worker read values of other workers with a bus delay | Documented: `$getTag` returns the latest value received (≤ one window old); `$setTag` goes to the owner and is applied there. |
| Settings differ between nodes (running projects, DAQ) | Each node logs its running projects and settings key in `fuxa_nodes`; `GET /api/scale/status` flags differences. |
| Redis memory growth | Streams trimmed with approximate `MAXLEN`; replies and commands have a TTL; the last-values hash holds one entry per tag. |
| New dependency `ioredis` | Loaded only in scaled mode; the tests use an in-memory bus fake (like `memory-lease.js`) and a Redis container in CI for the integration tests, skipped without `FUXA_TEST_REDIS`. |
