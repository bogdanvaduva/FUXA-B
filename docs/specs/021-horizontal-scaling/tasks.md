# Tasks 021: Horizontal scaling

| | |
|---|---|
| Status | Approved 2026-12-15; implemented and verified (gate approved 2026-12-15) |
| Design | [design.md](design.md) · [data-model.md](data-model.md) (approved 2026-12-15 with ADR-009) |
| Order | Stage 1 (TASK-001…008) → stage 4 (TASK-009…014) → stage 2 (TASK-015…020) → stage 3 (TASK-021…027) → TASK-028, TASK-029 |

| Task | Title | FR / AC | State |
|---|---|---|---|
| TASK-001 | Settings 1.9, metrics module, `GET /api/scale/health` and `/status` (one server) | FR-8, AC-6 | Done |
| TASK-002 | Value dispatcher (server): index, window, batch, permissions | FR-3, FR-4, AC-2, AC-3, AC-19 | Done |
| TASK-003 | Client: batched `device-values` (`vb=1`), build | FR-4, AC-3 | Done |
| TASK-004 | DAQ write queue, fallback, SQLite `addDaqBatch` | FR-5, FR-6, AC-4 | Done |
| TASK-005 | `addDaqBatch` for PostgreSQL, InfluxDB, QuestDB, TDengine | FR-5, AC-4 | Done (TDengine: fallback, see below) |
| TASK-006 | Alarms checked on change | FR-7, AC-5 | Done |
| TASK-007 | Load test (`tools/loadtest`) | FR-1, FR-2, AC-1, AC-20 | Done |
| TASK-008 | Stage 1 docs and benchmark page | AC-1 | Done |
| TASK-009 | Schedulers in the project store (`schedulerstate`, one-time copy) | ADR-009, FR-24 | Done |
| TASK-010 | Alarm storage per project (`forProject`) | FR-23 | Done |
| TASK-011 | Project runtimes run alarms, notifications, scripts | FR-23, FR-24, AC-16 | Done |
| TASK-012 | Scheduler per project with `last_run` guard | FR-24, FR-25, AC-17 | Done |
| TASK-013 | REST and socket routing of alarms, scripts, scheduler by project | FR-23, FR-24, AC-16 | Done |
| TASK-014 | Stage 4 docs | — | Done |
| TASK-015 | Scaled mode init: roles, node id, checks, HA health in scaled mode | FR-9, FR-10, AC-7 | Done |
| TASK-016 | Bus (`ioredis`) and `memory-bus` test helper, `compose.redis.yml` | ADR-001 | Done |
| TASK-017 | Values on the bus: publish (worker), cache and dispatch (front), outage | FR-11, FR-15, AC-8, AC-11 | Done |
| TASK-018 | Commands and bus devices facade | FR-13, AC-9 | Done |
| TASK-019 | Live bridge and bus alarms facade, `run-script` | FR-11, AC-8 | Done |
| TASK-020 | Role wiring in the runtime (front without devices, worker without views) | FR-10, FR-11, FR-26 | Done |
| TASK-021 | Node registry (`fuxa_nodes`), `/api/scale/status` in scaled mode | FR-21, AC-6 | Done |
| TASK-022 | Shard leases, worker device filter, fencing | FR-16, FR-17, FR-19, AC-12, AC-13 | Done |
| TASK-023 | Coordinator | FR-18, FR-20, AC-12, AC-14 | Done |
| TASK-024 | Project lease for alarms, scripts, scheduler in scaled mode | FR-25, AC-17 | Done |
| TASK-025 | Gateways in scaled mode (forwarding, remote hub) | FR-14, AC-10 | Done |
| TASK-026 | Project changes on workers | FR-22, AC-15 | Done |
| TASK-027 | Scaled integration tests (PostgreSQL + Redis), upgrade HA ↔ scaled | AC-8…AC-18 | Done |
| TASK-028 | Scaling docs (`HowTo-Scaling.md`, Architecture, HA, Gateway, Settings, Known limitations) | — | Done |
| TASK-029 | Verify report | all | Done (amber, gate approved, ADR-010 accepted) |

## TASK-001
1. **Given** settings without the new keys. **When** merged with the defaults. **Then** `liveValues`, `daqQueue`, `scale` have the defaults and the version is 1.9.
2. **Given** counters, gauges and histograms recorded. **When** `metrics.snapshot()` is read. **Then** rates, percentiles and event-loop delay are present.
3. **Given** an admin. **When** `GET /api/scale/health` and `/status`. **Then** 200 with the snapshot / `{ enabled: false, nodes: [self] }`; a non-admin is refused.

## TASK-002
1. **Given** views subscribed to different tags. **When** a device changes tags. **Then** each view gets only its subscribed, readable tags.
2. **Given** window 100 ms and a tag changing 50 times/s. **Then** about 10 messages/s with the latest value; window 0 sends every change.
3. **Given** `vb=1`. **Then** one `{ batch: [...] }` per flush with all devices; without it, `{ id, values }` per device.
4. **Given** tag permissions. **Then** unreadable tags are never sent; a permission change rebuilds the filters.
5. Socket disconnect or project change removes the socket from the index; `noDirectEmit` still passes.

## TASK-003
1. The client applies `{ batch }` and `{ id, values }` messages alike (client test).
2. The socket handshake carries `vb=1`. Client build committed separately.

## TASK-004
1. **Given** samples added. **When** the flush runs. **Then** the backend gets them in one `addDaqBatch` call, in order.
2. **Given** more than `maxSamples`. **Then** the oldest are dropped and counted, logged at most once a minute.
3. **Given** a backend without `addDaqBatch`. **Then** `addDaqValues` is called per entry.
4. SQLite: one transaction per batch; rows equal to the old path.

## TASK-005
1. PostgreSQL (`FUXA_TEST_PG`): one insert per batch, rows equal to the old path.
2. InfluxDB, QuestDB: one write per batch (client stubs).
3. Deviation from design §2.4: TDengine has no `addDaqBatch`; the queue calls its `addDaqValues` per entry. Its
   sub-table per device keys the rows by timestamp, so a multi-row insert with one time per batch would overwrite rows.

## TASK-006
1. **Given** recorded value sequences (levels, delays, bitmask, ack timeouts). **When** played to the old and the new check. **Then** identical states, history writes and actions.
2. Only alarms of changed tags and pending alarms are checked.

## TASK-007
1. The load test runs against a local server and writes `report.json` and `report.md` with the FR-2 values and a verdict.
2. An invalid run (generator overloaded) exits with 2.

## TASK-008
Settings, Architecture, Known limitations, CHANGELOG, `docs/Scaling-Benchmarks.md` (nav) with the method and the numbers measured.

Measured (laptop, server + generator + PostgreSQL on one machine): before spec 021 the server stops answering within the
warm-up (FAIL); stage 1 PASS with delay p95 193 ms / p99 567 ms, event loop p99 71 ms, 0 history samples dropped.
The first baseline run showed two load test defects, fixed here: (1) the verdict passed a stalled server, it now also
checks the changes really sent (≥ 90 % of the target), that delays were measured, view and gateway disconnects, and
health requests answered within 5 s (a server without `/api/scale` is not counted as missed); (2) the delay
percentiles were those of the last 10 s window of the metrics histogram, they now cover the whole measured period
(own histogram, 5 % buckets). Own closes at the end of a run are no longer counted as disconnects.

## TASK-009
Implemented outside `TableType` like the alarm tables (data-model §2 says "a `TableType`": a key/value `TableType`
cannot hold the `id`/`data`/`last_run` columns, and `clearProject` would empty it at every save). It travels with
`exportAlarmTables` / `importAlarmTables` (storage switch, both directions) and `exportAlarmProject` /
`importAlarmProject` (copy to a new project, without `last_run`); `npm run migrate-storage` copies and verifies it.
`scheduler-storage` now starts after `project.init`.
1. **Given** `scheduler.db` with rows. **When** the server starts. **Then** the rows are in `schedulerstate` under the open project, the file is unchanged, and a second start doesn't copy again.
2. Schedulers saved, read, deleted per project, both store types; a project delete removes them; a storage switch carries them.

## TASK-010
`alarmstorage.forProject(id)`, also exposed as `alarms.storeOf(id)` so `runtime/index.js` needs no new `require`.
1. **Given** two projects. **When** alarms are stored with `forProject(A)` and `forProject(B)`. **Then** each sees only its own state and history.

## TASK-011
The context has `checkPermission`, `localization`, `alarmStore`, the managers and `scriptSendCommand`; a `live`
member is not needed (the managers emit on the context `events`: `alarms-status:changed` and `script-console` are
forwarded to the project room by the runtime). A reload resets only the managers whose definitions changed, and
starts them again after a failed start.
1. **Given** A open and B in `runtimeProjects`. **When** B's alarm condition happens. **Then** B's alarm activates, is stored under B, runs its action; A untouched.
2. B's scripts run with B's tags; B's alarm status goes to B's room only.
3. Stopping B stops its managers.

## TASK-012
`scheduler-service` is a factory (`create()`); the module is the open project's instance, a project runtime creates its
own with `schedulerStorage.forProject(id)`, `live` bound to its room and `tag-value:changed` for the tags its
scheduler subscribes to; `dispose()` on stop. Guard keys `<device>/<event id>/on|off`, value the slot time
(node-schedule `fireDate`); PostgreSQL locks the row (`FOR UPDATE`). A failing guard lets the slot run (logged).
1. Schedulers of A and B run in their own projects.
2. **Given** `last_run` recorded for a slot. **When** another scheduler instance starts. **Then** that slot doesn't run again.

## TASK-013
The query is `?project=<name>`, the name the views already use (`api/project-managers.js`, middleware after the token
check; 404 unknown, 409 not running, 403 forbidden). The client adds it to the alarm, script and scheduler requests of
the views (`RuntimeProject.query()`). The views acknowledge alarms over REST (`/api/alarmack`), not over the
socket: on the socket only the alarm status (`alarms-status` `get`) is routed by the socket's project; the
scheduler states were already sent per project (TASK-012).
1. REST alarms, ack, history, run script, scheduler with `?project=B` act on B; without → open project.
2. Sockets of a view with `?project=B` get B's alarms and ack B's alarms.

## TASK-014
Done with TASK-013: `HowTo-Project-Runtimes.md` (table and the `?project` endpoints), Architecture (roadmap row 6,
limits), Known limitations (recipes and reports only for the open project), CHANGELOG.
`HowTo-Project-Runtimes.md`, Architecture (phase 3 limits), Known limitations, CHANGELOG.

## TASK-015
`runtime/scale/index.js` (config, checks, `health()`) and `runtime/scale/redis.js` (`ioredis` client, `ping`),
loaded only in scaled mode. The project store type is `postgres` (the value of `storage.type`). Until TASK-020 a
server whose checks pass processes the project whatever its role. `docs/HowTo-Scaling.md` starts here (status
table) and is completed by TASK-028.
1. Scaled mode off: nothing of `runtime/scale` loaded beyond the check.
2. **Given** scaled mode with SQLite or Redis unreachable. **Then** logged, no processing, retried.
3. Role from settings and `FUXA_ROLE`; node id rules; `/api/ha/health` 200 on fronts.

## TASK-016
`test/helpers/memory-bus.js` is an in-memory Redis (the few ioredis calls the bus uses) under the real
`runtime/scale/bus.js`, rather than a second implementation of the bus interface: the contract tests then check the
same code on both, and the outage is simulated on the connection (`hub.down()` / `up()`). Readers return
`{ ready, stop }`; `serveCommands` and the reply reader start from the end of their stream. Beyond design §4.2:
`getAlarms(projectId)` (the kept snapshot) and `setGateway` / `getGateways` (the `gw` hash of data-model §3).
1. `memory-bus` and the Redis bus pass the same contract tests (values, last, events, commands with deadline, reply).
2. Redis down: commands reject at once; `up`/`down` events.

## TASK-017
`runtime/scale/values.js`: `createPublisher` (worker; a failed publish drops the live values, counted in
`bus.values.dropped`, logged once per outage) and `createFront` (`follow` / `unfollow` / `reconcile`, value
cache, `getDevicesValues`, `getTag`). The loaded last values are dispatched as a change. A duplicate is a value
with the same timestamp and value as the cached one. On `up` the front loads the last values again and reads on
from there (the outage's backlog is not replayed). Wired to the runtime by TASK-020.
1. A worker's values reach the views of two fronts.
2. A front starting late loads the last values, then follows the stream, without a gap.
3. Bus down: views get `connect-error` status, snapshot qualities bad; bus up: values flow without restart.

## TASK-018
`runtime/scale/bus-devices.js` (facade, extras `setStatus` / `isBusFacade` not enumerable so the key sets are
equal) and `runtime/scale/commands.js` (worker; command types `write`, `browse`, `attributes`, `device-call`, each
with an allow-list of devices functions; `register(type, handler)` for TASK-019). `ownerOf(projectId, deviceId)`
and `owns` are injected (shard cache, stage 3); `local` runs a device owned by this node without the bus.
`getDevice` (the driver object) returns null on a front; `getSupportedProperty`, `getRequestResult` and
`browseForDevices` without a device run on the front's own (not started) devices manager (`fallback`).
1. A write on front A reaches the owner and the reply comes back.
2. A command past its deadline is not run; no owner → `no-owner`; bus down → `bus-unavailable`.
3. The facade has exactly the devices exports.

## TASK-019
`runtime/scale/live-bridge.js` (`createWorker`: `attach(projectId, events)`, `publishAlarms`, `publishScriptCommand`;
`createFront`: `follow` / `reconcile`, loads the kept snapshot on follow and on `up`) and `runtime/scale/bus-alarms.js`
(`createAlarms`, `createScripts`, `registerHandlers` on the worker's commands). The snapshot is
`alarmsMgr.getSnapshot()` (active alarms and actions with their permission resources); `alarms.snapshotView`
(values, status, string) gives from it the manager's answers (checked against a real manager). Deviations from
design §4.6: the alarm history is a command (`alarm-history`) to the worker, which has the alarm definitions needed to
filter and colour it, rather than a read of the store on the front; system functions have their own command
`run-sys-function`; the scripts facade checks `isAuthorised` on the project definition and sends the user's
tag-permission context with the command.
1. Alarm status, device status, script console and `$setView` from a worker reach the views on the fronts, per project.
2. Alarm ack and run script from a front reach the project worker.

## TASK-020
Committed with TASK-021…027 (the wiring needs the shards and leases of stage 3, and their tests need the wiring).
`runtime/scale/node.js` wires a node for the open project from the parts of TASK-016…019 and stage 3; `runtime/index.js`
starts it in `startProcessing` (`scale.startNode(hooks)`, `scale.stopNode()`), and `runtime.devices`, `alarmsMgr`,
`scriptsMgr`, `gatewayHub` return the node's facades while it runs. Values reach the views only through the bus, also on a
`both` node; a local device's values go to the bus (`node.publishLocal`), its status through the live bridge. A worker
refuses sockets, has no gateway hub, and its API answers 503 except `/api/ha/health`, `/api/scale/*`, `/api/version`
(`api/index.js` `workerOnlyRoutes`). Deviation: scaled mode runs **only the open project**; `runtimeProjects` is ignored
(logged), as the intent puts all tags in one project. Tests: `test/scale/roles.test.js` (live-runtime harness with
`scaleBus` / `scaleControl` / `scaleIntervals`), `test/scale/cluster.test.js`.
1. Role `front`: no devices started, facades in place; role `worker`: no socket.io, no gateway hub; role `both`: everything with local shortcuts.
2. Scaled mode off: unchanged behaviour (existing suites).

## TASK-021
`runtime/scale/control.js` (the PostgreSQL control plane of data-model §1, every table created at start) and
`runtime/scale/nodes.js` (heartbeat every `heartbeatMs`, alive within 3 heartbeats, row deleted on a clean stop, settings
key without secrets, `status()`). `GET /api/scale/status` uses `scale.clusterStatus()` and also gives the coordinator.
`test/helpers/memory-control.js` passes the same contract tests (`test/scale/control.test.js`, PostgreSQL with `FUXA_TEST_PG`).
1. Nodes upsert their rows; dead nodes are not alive; `/api/scale/status` lists nodes, shards, project leases, `settingsDiffer`.

## TASK-022
`runtime/scale/shards.js`: `shardOf` / `shardsOf` (weight = tags, min 1), `createWorker` (renew all, release what moved,
claim what is assigned, fencing checked every 500 ms: no renewal for `shardLeaseSeconds − 2 s` stops every shard),
`createCache` (owners and project-lease holders, refreshed every 2 s and once before a no-owner answer: the facades call
`refreshOwners`). A renewal does not extend an expired lease (`expires_at >= now()`): it is lost and stopped. The devices
manager gets `setFilter`, `stopDevice`, `runs` (not enumerable): `load` / `updateDevice` run only the filtered
devices, `stopDevice` stops one without touching the tag permissions.
1. Claim, renew, release, epoch as data-model §1 (PostgreSQL).
2. A worker that cannot renew stops its shards before expiry; never two owners (simulated devices).
3. The worker loads only its devices.

## TASK-023
`runtime/scale/coordinator.js`: `plan()` (pure) and the loop on the holder of the shard `coordinator` (project 0); it
also logs the nodes whose settings key differs and deletes node rows not seen for 1 h. A shard moves at most once per
round and per `rebalanceMinIntervalSec`; a move is made only when the shard is lighter than the gap.
1. Assignment spreads by tags within ±20 %, fewest moves, moved at most once per `rebalanceMinIntervalSec`; dead worker's shards reassigned at once.

## TASK-024
`runtime/scale/project-lease.js` on `fuxa_ha_lease` (through the control plane, same SQL as `ha/pg-lease`), with fencing.
The holder runs a `ProjectRuntime` of the open project whose devices are a bus devices facade (local shortcut for its own
shards) and whose values come from the bus; its alarms snapshot, script console and script commands go to the bus.
Deviation: the spread rule (a worker holding another project lease waits) is not needed with one project in scaled mode.
The scheduler's slot guard (`claimSchedulerSlot`, TASK-012) keeps a slot from running twice after a takeover.
1. One worker per project runs its managers; on failure another takes over within the lease time; scheduler slot not run twice.

## TASK-025
`runtime/scale/gateways.js`: `createFront` (gateways connected here in the bus hash `gw`, hub events of their devices
forwarded as `gateway-in` to the owner of `gw:<id>`, backfill with a 30 s deadline; `gateway-out` answered on the hub) and
`createRemoteHub` (the hub of the gateway proxies on a worker; a subscription loads the current entry from the front).
Deviation: the hub acknowledges a backfill chunk when it hands it on, as before scaled mode; a chunk lost on the way is
covered by the DAQ check of the proxy (spec 019) only when the gateway sends it again.
1. A gateway connected to front A: values reach the owning worker and the views; backfill acked after storing; write from a view reaches the gateway.

## TASK-026
`node.projectChanged()` (from `runtime.update` on the node where the editor saved, and from the external change of the
store on the others): the facades rebuild, a worker starts the devices added to its shards, restarts its changed devices
and stops the removed ones; the coordinator assigns new shards at its next round; the project worker reloads.
1. Device added, changed, removed in the editor: the right worker starts, restarts, stops it; the others keep running.

## TASK-027
`test/helpers/scale-cluster.js` (nodes of `runtime/scale/node.js` with simulated devices; memory, or Redis + PostgreSQL) and
`test/scale/cluster.test.js` (2 fronts, 2 workers; the same suite on memory always and on `FUXA_TEST_REDIS` +
`FUXA_TEST_PG`); AC-18 in `test/scale/control.test.js` (HA pair → scaled → HA pair on one store). The load criteria
(AC-8 reconnection time, AC-13 under load, AC-14, AC-20) need the load test on several machines: see the verify report.
Integration tests with `FUXA_TEST_PG` + `FUXA_TEST_REDIS` (2 fronts, 2 workers): AC-8, AC-9, AC-11 … AC-15, AC-17, AC-18.

## TASK-028
`docs/HowTo-Scaling.md` (nav), Architecture (phase 6), HA, Gateway, Settings, Known limitations, CHANGELOG, AGENTS.md notes, CONTRIBUTING (`FUXA_TEST_REDIS`, load test).

Done: `HowTo-Scaling.md` (roles and shards, gateways, project changes, HA ↔ scaled, status; open-project note and
status table), Architecture phase 6 row, HA (pointer to the scaled mode), Gateway (section Scaled mode), Settings
(no longer "in progress"), Known limitations (not yet measured on a cluster, open project only, `$getDevice` on fronts,
backfill ack), CONTRIBUTING (memory control and the cluster harness), CHANGELOG, AGENTS.md notes.

## TASK-029
`verify-report.md`: every AC with its evidence.

Done: the functional ACs pass; AC-2 (at 100 000 tags), AC-8, AC-10, AC-11, AC-13, AC-14 and AC-20 are partial
because they need a multi-machine cluster, deferred by ADR-010 (accepted 2026-12-15). Added for AC-12 the
coordinator test with 4 workers, 100 devices and a fifth worker joining.
