# Intent 021 — Horizontal scaling: one project with 100 000 tags on several servers

| | |
|---|---|
| Status | Approved 2026-12-15; the open questions take their proposed answers (PRD 021, section 6) |
| Requested by | Project owner, 2026-12-15 |

## Why

FUXA-B spreads device reading over gateways and has high availability (spec 004), but
everything central still runs in **one process per project**: the active server reads or
receives every value, sends it to every browser, writes the history and checks the alarms.
The standby servers do no work and only add redundancy, not capacity. A large plant with
about **100 000 tags in one project** therefore has a hard limit: one server's CPU and event
loop. Nobody knows where that limit is, because there is no load measurement.

The hot spots seen in the code today (2026-12-15):

1. Sending values to browsers re-filters the changed tags against each browser's
   subscription list on every value event (`runtime/index.js`, `sendDeviceValuesTo`): the
   cost grows with tags × subscribed tags × browsers.
2. History on SQLite writes one `INSERT` per tag value without a transaction
   (`storage/sqlite`); PostgreSQL writes one multi-row insert per device batch, with no queue
   or flow control in front of it.
3. Alarms are checked by a timer that scans every alarm, changed or not (`runtime/alarms`).
4. Polling, scale scripts, alarms, history and socket encoding share one event loop.
5. There is no channel between servers for live values: gateways connect to the active
   server only, and socket.io has no adapter, so a second server cannot serve live views.
6. Alarms, scripts, the scheduler, recipes, notifications and reports run only for the
   **open** project, not for the other running projects (`docs/HowTo-Project-Runtimes.md`).
   Alarm state and history are already stored per project (spec 007); the sentence "the
   alarm store has no project column yet" in `docs/Architecture.md` is out of date.

## Who

- Integrators and operators of large plants (tens of thousands to 100 000 tags in one
  project, many operator screens), who need more capacity than one server gives.
- Administrators who want to add capacity by adding servers, without splitting the plant
  into several projects.

## Outcome

1. **Measured.** A repeatable load test that simulates N tags changing at rate R with M
   connected views and reports CPU, event-loop delay, value delay to the browser and history
   throughput. Its results are published in the docs, before and after the changes.
2. **Faster on one server.** A value reaches only the browsers that subscribed to it;
   browsers get changes in small grouped batches; history is written in batches; alarms are
   checked when their value changes. A single server handles noticeably more tags than today
   (target set in the PRD).
3. **Scaled out within one project.** With the scaled mode switched on:
   - **Redis Streams** is the bus between the parts: values, writes, alarm and status events.
   - **View and socket servers are stateless and all active** behind a load balancer. Any of
     them serves the editor, the views and live values. Adding one adds browser capacity.
   - **Processing runs on workers.** The project's devices are split into shards; each shard is
     owned by one worker at a time (a lease, as in spec 004), and another worker takes it over
     when the owner fails. Adding a worker adds reading and processing capacity.
   - **Alarms, scripts and the scheduler run per project**, for every running project, not
     only the open one, on the workers.
4. A small install keeps working exactly as today: one server, no Redis, the same settings.

## Decisions already taken by the project owner (2026-12-15)

- Splitting happens **within one project** (one project may hold all 100 000 tags), not only
  by project.
- The bus is **Redis Streams**.
- View and socket servers are **stateless and all active**.
- Processing (devices, history, alarms, scripts, scheduler) runs on **workers**.
- Alarms and scripts run **per project** (all running projects).

## Non-goals

- Splitting one device's tags across workers: the smallest unit of sharding is one device
  (proposed; see open questions).
- Replacing the project store: projects stay in SQLite or PostgreSQL; the scaled mode
  requires PostgreSQL (several servers already need it, spec 004).
- Redis for small installs: without scaled mode nothing needs Redis.
- Running Redis itself: FUXA-B connects to a Redis (standalone, Sentinel or cluster, to be
  decided) that the administrator provides; it does not install or operate it.
- A new historian: history keeps using the existing DAQ backends (SQLite, PostgreSQL,
  InfluxDB, QuestDB, TDengine). Only the write path changes.
- Changing the gateway protocol for the plant side: gateways still open the connection
  outwards and need no inbound port.
- Changes to the editor or the view designer beyond what live values need.

## Open questions for the PRD

1. **Targets.** 100 000 tags at what change rate (for example 10 % per second)? How many
   connected views, how many subscribed tags per view? Maximum delay from device to browser?
   History rate? These set the pass/fail of the load test.
2. **Shard unit.** One device per shard unit, with devices of one gateway kept together
   (proposed), or a finer split?
3. **Scripts across shards.** A script reads and writes tags of any shard (`$getTag`,
   `$setTag`). Proposed: scripts and the scheduler of a project run on one worker (one lease
   per project) that reads a shared value cache and sends writes through the bus.
4. **Alarms.** Checked on the worker that owns the tag (spread), or on one alarm worker per
   project fed by the bus (simpler, ordered history)?
5. **Gateways.** Do gateways keep connecting to the hub of any front server, which forwards to
   the bus (proposed: Redis stays inside the server network), or do they write to Redis
   directly?
6. **Relation to spec 004.** Does the active/standby mode remain as is for installs without
   Redis (proposed: yes), and does the scaled mode replace it?
7. **Redis availability.** What setups are supported (standalone, Sentinel, cluster), and what
   happens to live values and writes while Redis is unreachable (buffer, refuse writes)?
8. **Delivery.** One spec with stages (1: measurement and single-server fixes, 2: bus and
   stateless front servers, 3: workers and shards, 4: per-project alarms, scripts and
   scheduler), each stage shippable and verified on its own (proposed), or separate specs
   021–024?
9. **Upgrade.** How does an existing HA pair move to the scaled mode, and back?
