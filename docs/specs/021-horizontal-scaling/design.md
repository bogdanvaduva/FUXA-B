# Design 021: Horizontal scaling

| | |
|---|---|
| Status | Approved 2026-12-15 (with ADR-009) |
| PRD / Plan | [prd.md](prd.md) · [plan.md](plan.md) (approved 2026-12-15, ADR-001…008) |
| Data model | [data-model.md](data-model.md) |
| Delivery order | Stage 1 → stage 4 → stage 2 → stage 3 |

Paths are relative to `server/` unless they start with `client/` or `tools/`.

## 1. Settings

`settings.default.js` `version` 1.8 → **1.9**. New keys (full shape in data-model §4):

| Key | Default | Stage | Meaning |
|---|---|---|---|
| `liveValues.windowMs` | `100` | 1 | Grouping window of values to views (FR-4). `0` = send at once, as today. |
| `daqQueue.maxSamples` | `100000` | 1 | Bound of the DAQ write queue per DAQ node (FR-6). |
| `daqQueue.flushMs` | `500` | 1 | Flush the queue at least this often. |
| `daqQueue.batchSize` | `5000` | 1 | Flush when this many samples are queued; also the largest batch written. |
| `scale.enabled` | `false` | 2 | Scaled mode (FR-9). |
| `scale.role` | `'both'` | 2 | `front`, `worker`, `both` (FR-10). Env `FUXA_ROLE=front\|worker\|both` wins when `scale.enabled`. |
| `scale.node` | `''` | 2 | Node id; env `FUXA_NODE`; empty → `ha.node`, else `<hostname>:<port>`. |
| `scale.redis` | see data-model | 2 | `url`, or `sentinels` + `name`; `password`, `tls`, `prefix` (default `fuxa`). |
| `scale.heartbeatMs` | `2000` | 2 | Node registry and health write interval. |
| `scale.commandTimeoutMs` | `5000` | 2 | Deadline of a command (write, browse, …) (FR-13). |
| `scale.shardLeaseSeconds` | `15` | 3 | Shard and project lease time. |
| `scale.rebalanceMinIntervalSec` | `60` | 3 | A shard is not moved more often (FR-18). |
| `scale.streamMaxLen` | `{ values: 100000, events: 10000, commands: 10000 }` | 2 | Approximate `MAXLEN` of the streams. |

`FUXA_ROLE=gateway` keeps its meaning (spec 011); `front`/`worker`/`both` are only read when
`scale.enabled` is true, otherwise logged and ignored.

## 2. Stage 1 — measurement and one server

### 2.1 Metrics (`runtime/metrics/index.js`)

```js
metrics.counter(name).inc(n = 1)            // monotonically increasing; rate computed per 10 s window
metrics.gauge(name).set(v)
metrics.histogram(name).record(ms)          // fixed log buckets 1 ms … 60 s; p50/p95/p99
metrics.snapshot() -> { node, role, uptimeSec, eventLoop: { p50, p99 }, memory: { rss, heapUsed },
                        values: { inPerSec, outPerSec, delayMs: { p50, p95, p99 } },
                        sockets, daq: { queued, droppedTotal, writtenPerSec, flushMs: { p50, p99 } },
                        alarms: { checkedPerSec }, bus?: { connected, lagMs }, shards?: n }
```

* Event loop: `perf_hooks.monitorEventLoopDelay({ resolution: 20 })`, reset every 10 s.
* `values.in` counted in `runtime/index.js` `updateDeviceValues` (and in project runtimes'
  `sendValues`); `values.out` in the dispatcher per tag value sent; `values.delayMs` = send time
  − `tag.timestamp` when the dispatcher flushes.
* Dropped DAQ samples are logged with `logger.warn` at most once per 60 s with the count since
  the last message.

### 2.2 Health API (`api/scale/index.js`)

Mounted in `api/index.js` like `haApi`, behind `authMiddleware` + admin check
(`verifyGroups`, same as `/api/ha/status`).

| Route | Answer |
|---|---|
| `GET /api/scale/health` | `200` `metrics.snapshot()` of this node. |
| `GET /api/scale/status` | `200` `{ enabled, node, nodes: [...], shards: [...] }` (data-model §1). Without scaled mode: `{ enabled: false, node, nodes: [ self ], shards: [] }`. |

Non-admin → `401/403` as the other admin routes (AC-6).

### 2.3 Value dispatcher (`runtime/live/value-dispatcher.js`)

```js
const dispatcher = ValueDispatcher.create({ live, settings, logger, metrics, tagPermissionForProject });
dispatcher.subscribe(socket, projectId, tagIds)   // replaces socket.tagsClientSubscriptions handling
dispatcher.unsubscribe(socket)                     // on disconnect / project change (reattach)
dispatcher.permissionsChanged(projectId)           // rebuild read filters (spec 012 version bump)
dispatcher.push(projectId, deviceId, tags)         // a device-value:changed event
dispatcher.flush()                                 // timer, every windowMs
```

* Index per project: `Map<tagId, Set<socket>>`. `subscribe` removes the socket from its old tags
  and adds it to the new readable ones (read filter of spec 012 applied **once** at subscription,
  unreadable tags reported with the existing `cmd: 'unauthorized'` message).
* With `settings.broadcastAll === true` the index is not used: every socket of the room gets every
  readable tag (restricted-tags grouping as today).
* `push` puts each changed tag into `pending: Map<socket, Map<tagId, {deviceId, value, timestamp, quality}>>`
  for every socket in the tag's set (latest value wins).
* `flush` (every `windowMs`): per socket, groups the pending values by device and emits one
  message. Sockets whose pending maps hold the same tag set at the same flush share one payload
  object (encoded once by socket.io per distinct object reference).
* `windowMs = 0`: `push` emits immediately per socket (one message per device event, old shape).
* Message shape (ADR-006): clients that connected with handshake query `vb=1` get
  `device-values` `{ batch: [ { id: deviceId, values: [ { id, value, timestamp, quality } ] } ] }`;
  others get one `{ id, values }` per device as today.
* Replaces the `broadcastAll === false` branch of `sendDeviceValuesTo`; `runtime.emitDeviceValues`
  (scheduler) goes through `push`. `cmd: 'get'` (full snapshot) is answered at once, unbatched.
* `test/runtime/noDirectEmit.test.js` keeps passing: the dispatcher emits through
  `live.forEachSocketIn…`.

Client (`client/src/app/_services/hmi.service.ts`): add `vb: '1'` to the socket `query`; in the
`DEVICE_VALUES` handler, if `message.batch` is an array, apply each `{ id, values }` with the
existing per-device code. No other client change.

### 2.4 DAQ write queue (`runtime/storage/daq-queue.js`)

```js
const q = DaqQueue.create({ node: daqNode, settings, logger, metrics });
q.add(tags, deviceName, deviceId)   // returned to the drivers instead of daqNode.addDaqValues
q.flush() -> Promise                // timer every flushMs, or when queued >= batchSize
q.close() -> Promise                // final flush (device stop, runtime stop)
```

* `add` copies, for each tag with `tag.daq && (tag.daq.enabled || tag.daq.restored)`, the fields the
  backends read (`id`, `name`, `type`, `value`, `timestamp`, `daq: { enabled, restored }`) into one
  entry `{ tags: {…}, deviceName, deviceId, ts }`, because drivers mutate their tag objects.
  The decision *whether* to store a sample stays in the drivers/`device-utils` (`tagDaqToSave`).
* Queue length = number of samples. Over `maxSamples`: drop the oldest entries, count
  `daq.droppedTotal` (FR-6).
* Only one flush runs at a time per node; `add` never awaits.
* Backends get `addDaqBatch(entries) -> Promise`:

  | Backend | `addDaqBatch` |
  |---|---|
  | SQLite (`storage/sqlite`) | `BEGIN` … one prepared `INSERT INTO <table> (dt, id, value)` run per sample … `COMMIT`; new tag-map rows inserted first in the same transaction. Restore rows as today. |
  | PostgreSQL | one `INSERT … SELECT * FROM unnest($1::text[], $2::text[], …)` per batch (all devices), parameterised. |
  | InfluxDB / 1.8 | one `writePoints(points)` per batch (points built as today). |
  | QuestDB | one ILP buffer per batch, one `flush()`. |
  | TDengine | multi-row `INSERT` per sub-table, one statement per batch up to 1 MB. |

  A backend without `addDaqBatch` gets the fallback: call its `addDaqValues` per entry in order.
* `daqstorage.addDaqNode` returns `q.add`; `daqstorage.reset()` closes the queues (final flush).

### 2.5 Alarms on change (`runtime/alarms/index.js`)

* `_loadAlarms` builds `byTag: Map<variableId, alrkey[]>` (the `alarms` map is already keyed by tag).
* Subscribes to `runtime.events` `device-value:changed`; for each changed tag id in `byTag` adds
  the key to `dirty: Set`.
* `_checkAlarms` (same 1 s timer, kept) evaluates **only** `dirty ∪ pending`, where `pending` holds
  the keys of alarms whose `check()` left them waiting on a time condition (`ontime` set and not yet
  active, delay/timeout running, active not acknowledged with timeout); a key leaves `pending` when
  its alarms are all idle. Then clears `dirty`.
* `alr.check()` is unchanged → same states, history and actions (AC-5). A full scan runs once after
  load and after each `_loadAlarms`.
* Test: a recorded value sequence is played against a copy of the old `_checkAlarms` and the new one;
  outputs (states, `setAlarms` calls, actions) are compared.

### 2.6 Load test (`tools/loadtest/`)

```
cd server && npm run loadtest -- --url https://host:1881 --key <admin api key> \
    --tags 30000 --devices 60 --rate 0.1 --views 50 --subscribe 1000 --duration 600 \
    [--writes 10] [--gateways 4] [--processes 1] [--profile stage1|scaled] [--out report.json]
```

* `tools/loadtest/index.js` (Node 22, deps: `ws`, `socket.io-client`, from `server/node_modules`).
* Setup: creates (or reuses) project `loadtest-<tags>` through the REST API: `D` devices of type
  gateway proxy spread over `--gateways` gateway ids, tags `Number`, DAQ enabled on change, one alarm
  per 1 000 tags; creates an API key bound to nothing (gateways) and `--views` users or uses the admin.
* Gateways: each a `ws` connection with the protocol of `runtime/gateway/protocol.js`; every
  `1000 / (rate × 10)` ms it sends `values` for a random `rate`-share of its tags, value
  `{ v: random, s: sendTimeMs }` encoded as the number `v` with `timestamp = sendTimeMs`.
* Views: socket.io clients with token, `vb=1`, subscribe to `S` random tags; on each value,
  delay = `Date.now() − timestamp`, recorded in a histogram.
* Every 10 s it reads `GET /api/scale/health` (and `/api/scale/status` in scaled mode).
* Output: `report.json` (parameters, per-10-s series, totals, per-node health) and `report.md`
  with the verdict against the targets of PRD §6 (`--profile`). Exit code 0 pass, 1 fail.
* The generator records its own event-loop delay; a run is invalid (exit 2) when it exceeds 100 ms p99.

## 3. Stage 4 — alarms, notifications, scripts, scheduler per running project

### 3.1 Project context (`runtime/project-runtime/index.js`)

The `context` object of a `ProjectRuntime` gets the members the managers read (today only
`runtime.*` of the open project):

| Member | Source |
|---|---|
| `devices`, `daqStorage`, `events`, `logger`, `settings`, `projectId`, `projectName` | as phase 3 |
| `project` | adds `getAlarms()`, `getNotifications()`, `getScripts()`, `getSchedulers()`, `getProjectData()` read from the project definition (`_read()`) |
| `checkPermission` | `runtime.checkPermission` |
| `localization` | `runtime.localization` |
| `alarmsMgr`, `notificatorMgr`, `scriptsMgr` | the project's own instances (set after creation) |
| `scriptSendCommand(cmd)` | `live.emitToProject(projectId, 'script-command', cmd)` |
| `live` | `{ emit(event, data) }` → `live.emitToProject(projectId, …)` |
| `alarmStore` | `alarmstorage.forProject(projectId)` |

`ProjectRuntime.start()` after `devices.start()`: create and start `AlarmsManager.create(context)`,
`Notificator.create(context)`, `ScriptsManager.create(context)`, then load the project's schedulers;
`stop()` stops them in reverse order; `reload()` reloads them like the open project's
`update()` does. A manager start failure sets the runtime state `error` (start never rejects).

### 3.2 Manager changes

* `alarms/index.js`: storage through `runtime.alarmStore || alarmstorage` (open project unchanged);
  `alarms-status:changed` is emitted on `runtime.events`; the project runtime forwards it to
  `updateAlarmsStatus` for its room (new `runtime.updateAlarmsStatusOf(projectId)`).
* `alarms/alarmstorage.js`: `forProject(projectId)` returns an object with the same functions, every
  query bound to that `project_id` instead of `prjstorage.getCurrent()`'s project.
* `scripts/index.js`: `$setView`, `$sendMessage`, `$getAlarms…` use `runtime.*` from the context
  (already), console output emitted with the project id.
* `notificator/index.js`: no change beyond the context.
* Scheduler (`scheduler-service.js`, `scheduler-storage.js`): the storage moves from the local
  `scheduler.db` to the project store table `schedulerstate` (data-model §2, ADR-009) through
  `prjstorage` (both store types); `scheduler-storage` keeps its function names with a `projectId`
  argument. `loadSchedulers(projectId)` / `stopAllSchedulers(projectId)`; the service keeps a map per
  project and runs a scheduler's actions through that project's devices/scripts. One-time copy of
  `scheduler.db` under the open project (marker in `storemeta`, like spec 007).
* Socket handlers for alarms (`ALARMS_STATUS`, ack, history) and scheduler use `requireScope` (already
  per socket project) and pick the project's managers: `scopeOf(socket)` → `projectRuntimes.get(id)` or
  the open project's.
* REST: `/api/alarms`, `/api/alarmack`, `/api/alarmsHistory`, `/api/runscript`, `/api/scheduler*` accept
  an optional `project` query (name) and use that runtime's managers; missing → open project (today).

### 3.3 Duplicate guard

A project that is both the open project and listed in `runtimeProjects` already runs once (phase 3
rule); its managers are the module instances.

## 4. Stage 2 — scaled mode, bus, active front servers

### 4.1 Startup (`runtime/scale/index.js`)

```js
scale.init({ settings, logger, runtime, prjstorage }) -> { enabled, role, node, bus }
```

* `scale.enabled` false → returns `{ enabled: false }`; nothing else is required or loaded.
* Checks (FR-9, AC-7): `settings.storage.type === 'postgresql'`, Redis `PING` within 10 s. On
  failure: `logger.error('scale: …reason…')`, the server serves the editor/API but does **not**
  start processing nor accept gateways, and retries every 10 s.
* `ha.enabled` is ignored in scaled mode (logged); `GET /api/ha/health` answers 200 on every
  healthy front node (`role` reported as `front`/`both`), 503 on a worker-only node or when the bus
  is down.
* Role `front`: no devices, no managers; `runtime.devices` = bus devices facade (§4.4);
  `runtime.alarmsMgr` = bus alarms facade (§4.6); project runtimes created with the facades.
  Role `worker`: no HTTP listener except `/api/ha/health` and `/api/scale/*` (the express app is
  started with only those routers; no socket.io, no gateway hub). Role `both`: all.

### 4.2 Bus (`runtime/scale/bus.js`)

```js
const bus = Bus.create({ settings, logger, metrics, client? })   // client: ioredis or memory fake
bus.connected -> boolean; bus.on('up'|'down', fn)
bus.publishValues(projectId, deviceId, values, epoch)   // XADD values + HSET last (one pipeline)
bus.readValues(projectId, fromId, onBatch)               // XREAD BLOCK loop
bus.loadLast(projectId) -> { lastId, values: Map<tagId, entry> }
bus.publishEvent(projectId, type, data)
bus.readEvents(projectId, fromId, onEvent)
bus.sendCommand(toNode, cmd) -> Promise<reply>           // XADD cmd:<to>, waits on own reply stream
bus.serveCommands(handler)                               // XREAD cmd:<self> from '$'
```

* ioredis with `maxRetriesPerRequest: null`, `enableOfflineQueue: false` (commands fail at once
  when down), Sentinel when `scale.redis.sentinels` is set, `tls: {}` when `scale.redis.tls`.
* Blocking reads use a second connection (`duplicate()`).
* Key names and fields: data-model §3.
* `test/helpers/memory-bus.js`: in-memory implementation of the same interface for unit tests;
  integration tests use a real Redis when `FUXA_TEST_REDIS` is set (`test/compose.redis.yml`).

### 4.3 Values on the front

* At start and at each `up`: for every running project, `loadLast` (records the stream's last id
  **before** `HGETALL`), fill the value cache, then `readValues` from that id; duplicates are
  dropped by comparing `timestamp`.
* Each batch → value cache update → `dispatcher.push(projectId, deviceId, tags)` → `values.in`.
* `down`: the front emits `device-status` `{ id, status: 'connect-error' }` for every device of every
  running project to its sockets and sets cached qualities to bad (`quality: 'bad-bus'`) so a
  `cmd: 'get'` snapshot shows them stale; commands reject at once with `bus-unavailable` (FR-15).

### 4.4 Bus devices facade (`runtime/scale/bus-devices.js`, ADR-004)

Implements the exports of `runtime/devices/index.js` (list in data-model §5):

| Group | Behaviour |
|---|---|
| Reads: `getTagValue`, `getDeviceValue`, `getDevicesValues`, `getDevicesStatus`, `getTagId`, `getDevice` (definition), `getTagFormat`, `getDeviceIdFromTag`, `getHistoricalTags`, `tagPermission` | From the value cache and the project definition (`project.getDevices()`); `getHistoricalTags` reads DAQ directly. |
| Commands: `setTagValue`, `setDeviceValue`, `enableDevice`, `setDeviceProperty`, `getDeviceProperty`, `setTagDaqSettings`, `getTagDaqSettings`, `browseDevice`, `browseForDevices`, `readNodeAttribute`, `getDeviceTagsResult`, `getRequestResult` | `bus.sendCommand(owner(deviceId), { type, projectId, deviceId, args, deadline })`; owner from the shard cache (§5.2). With `role: 'both'` and the shard owned locally → the local devices instance. |
| Lifecycle: `init`, `start`, `stop`, `load`, `update`, `updateDevice`, `removeDevice`, `isWoking` | No-ops on a front (`isWoking` false); `update` refreshes the definition. |

Command error codes returned to callers: `timeout`, `no-owner`, `bus-unavailable`, `refused`,
plus the device's own error. A write is acknowledged to the view only after the owner's reply.

### 4.5 Commands on the worker (`runtime/scale/commands.js`)

* `serveCommands`: for each command, `if (Date.now() > cmd.deadline) → drop, metric` (never run
  late, FR-13); check the shard is still owned (`epoch` match) else reply `no-owner`; run the call on
  the local devices instance of the project; reply `{ id, ok, result | error }` to `cmd.from`.
* Permissions are checked on the front before sending (unchanged code paths); the worker trusts the
  bus (Redis is inside the server network, FR-28).

### 4.6 Live bridge (ADR-003) and bus alarms facade

* Worker side: the project runtime's events `device-status:changed`, `alarms-status:changed`,
  `script-console`, `script-command` (`$setView`, …) and the alarms snapshot are published with
  `bus.publishEvent(projectId, type, data)`. Alarm snapshot: after each change, the list
  `alarmsMgr.getAlarmsValues()` (no permission filter) is published as `alarms-snapshot` and stored in
  the key `alarms:<project>` (data-model §3).
* Front side: `readEvents` → `device-status` → `live.emitToProject`; `alarms-snapshot` → bus alarms
  facade cache, then `updateAlarmsStatusOf(projectId)` (per-socket permission filtering as today);
  `script-console`/`script-command` → `live.emitToProject`.
* Bus alarms facade (`runtime/scale/bus-alarms.js`): `getAlarmsValues(permission)`,
  `getAlarmsString`, `getAlarmsHistory` (reads the store directly), `setAlarmAck`, `clearAlarms` →
  commands to the project-lease holder (§5.4).
* `/api/runscript` and the socket script test → command `run-script` to the project-lease holder.

### 4.7 Load balancer

Documented in `docs/HowTo-Scaling.md`: sticky sessions (cookie) or `transports: ['websocket']`;
health check `GET /api/ha/health`. The client already resubscribes on `connect`
(`hmi.service.ts`), so a reconnection to another front restores subscriptions (FR-12, AC-8).

## 5. Stage 3 — workers and shards

### 5.1 Node registry (`runtime/scale/nodes.js`)

Every node upserts its row in `fuxa_nodes` every `heartbeatMs`: role, projects running, settings key
(sha1 of `storage`, `runtimeProjects`, `daqstore`, `scale` minus secrets), `metrics.snapshot()`,
gateways connected (front). Alive = `last_seen > now() - 3 × heartbeat` (database clock). A clean stop
deletes the row.

### 5.2 Shard leases (`runtime/scale/shards.js`)

* Shard keys: `d:<deviceId>` (no `device.gateway`), `gw:<gatewayId>` (all devices with that gateway);
  the open project's server device (`'0'`, FUXA server tags) is shard `d:0` like any other.
* Claim / renew / release SQL in data-model §1. Each worker every `shardLeaseSeconds / 3`:
  1. renew all held leases in one statement; record `renewedAt` (local monotonic, taken **before**
     the query);
  2. if `now − renewedAt > shardLeaseSeconds − 2 s` → stop every held shard (fencing, FR-17);
  3. release held shards no longer assigned to it: stop the devices (`devices.removeDevice`), flush
     their DAQ queue, then `release`;
  4. claim assigned shards that are free or expired; on success start the devices
     (`devices.updateDevice` / gateway proxies), `epoch` stored with the shard.
* The worker's devices instance per project is created with `filter(device) → owned(shardOf(device))`
  (new option of `devices.create`/`load`), so `load()` starts only owned devices.
* Fronts cache `fuxa_shard_lease` (refresh every 2 s, and at once after a `no-owner` reply).

### 5.3 Coordinator (`runtime/scale/coordinator.js`)

One worker holds shard `coordinator` (project_id `0`). Every 5 s:

1. `workers` = alive nodes with role `worker`/`both`; `shards` = for each running project, the shard
   keys with weight = tag count (min 1).
2. Drop assignments of unknown shards; assignments whose target is not alive become unassigned
   (moved_at not checked: the owner is gone).
3. Unassigned shards, heaviest first → the least loaded worker.
4. Rebalance: while `maxLoad − minLoad > 0.2 × avgLoad`, take from the most loaded worker the heaviest
   shard with `weight < maxLoad − minLoad` and `moved_at < now − rebalanceMinIntervalSec`, move it to
   the least loaded; stop when none qualifies. At most 10 moves per round.
5. Write changed rows of `fuxa_shard_assignment`.

### 5.4 Project lease (alarms, notifications, scripts, scheduler)

The existing `ha/pg-lease.js` `claim(projectId, node, seconds)` on `fuxa_ha_lease`, one row per running
project, claimed by workers. Candidates: alive workers; a worker claims only when it holds no other
project lease or no other worker is free (spread). The holder runs the managers of §3 with the bus
devices facade (local shortcut for its own shards). The scheduler records `last_run` per scheduler
(data-model §2) in the same transaction as its decision to run, so a takeover never runs a slot twice
(AC-17).

### 5.5 Gateways in scaled mode

* Hub (front): on a gateway connection, `HSET gw <gatewayId> <node>` (with TTL refresh 10 s); the
  gateway gets its config from the front as today.
* Gateway → server messages (`values`, `backfill`, `health`, `result`) for project P are forwarded as
  command `gateway-in` `{ gatewayId, projectId, message }` to the owner of shard `gw:<gatewayId>` of P
  (deadline 30 s for `backfill`). The worker's gateway proxies get it through a **remote hub** object
  with the interface of `gateway/hub.js` used by `gatewayproxy` (`onValues`, `request`, …).
* `backfill-ack` goes back as the reply; the front then sends it to the gateway (dedupe in the proxy
  unchanged, spec 016/019).
* Worker → gateway requests (`write`, `browse`, `attributes`) → command `gateway-out` to the node from
  `HGET gw`, which sends it on the gateway socket and replies with the result.

### 5.6 Project changes (FR-22)

Workers receive external changes through PostgreSQL NOTIFY as today (`external-change.js`) and apply
them with `applyExternalChange` restricted to owned devices; the coordinator recomputes shards on the
next round (new device → assigned; removed → assignment and lease deleted).

## 6. Errors and logging

| Situation | Behaviour |
|---|---|
| Redis down | `bus down` logged once, `bus up` on return; fronts as §4.3; workers keep devices and DAQ; event publishing dropped (counted); project worker alarms skip tags of other workers marked bad. |
| PostgreSQL down | Lease renewals fail → fencing stops shards and managers; fronts serve what is cached; logged per failure kind once per minute. |
| Command to an unknown/dead owner | `no-owner` after the shard cache refresh; never queued. |
| Settings differ between nodes | `GET /api/scale/status` adds `settingsDiffer: true` on the nodes whose key differs from the coordinator's; logged by the coordinator once per change. |

## 7. Tests (mapping to the acceptance criteria)

| AC | Test |
|---|---|
| AC-1, AC-20 | `tools/loadtest` run (manual/CI job), report in `docs/Scaling-Benchmarks.md`. |
| AC-2, AC-3 | `test/runtime/valueDispatcher.test.js` (index, window, latest-wins, window 0, permissions, shared payload) + load test with ×10 unsubscribed tags. |
| AC-4 | `test/storage/daqQueue.test.js` (bound, drop count, ordering, close) + `addDaqBatch` per backend (SQLite real, PostgreSQL with `FUXA_TEST_PG`, others with client stubs). |
| AC-5 | `test/alarms/alarmsOnChange.test.js` (old vs new on recorded sequences). |
| AC-6 | `test/api/scaleApi.test.js` (admin, non-admin, scaled and not). |
| AC-7 … AC-15 | `test/scale/*.test.js` with `memory-bus` and `memory-lease`; `test/integration/scale.test.js` with `FUXA_TEST_PG` + `FUXA_TEST_REDIS` (2 fronts, 2 workers in one process via the harness `test/helpers/scale-cluster.js`). Fencing (AC-12) with an injected PostgreSQL failure on one worker and simulated devices that record concurrent readers. |
| AC-16, AC-17 | `test/runtime/projectRuntimeManagers.test.js` (two running projects, alarms/scripts/scheduler separated), scheduler takeover in `test/scale/projectLease.test.js`. |
| AC-18 | `test/integration/scaleUpgrade.test.js` (HA pair → scaled → HA pair, project rows unchanged by hash). |
| AC-19 | dispatcher permission tests + `test/scale/front.test.js` (two fronts, restricted user). |
| AC-21 | Full suites with and without `FUXA_TEST_PG` (and `FUXA_TEST_REDIS`). |

Dependency maps: `runtime/index.js` gets `./scale`, `./metrics`, `./live/value-dispatcher` → stubs added
to the tests that load it (AGENTS.md note).

## 8. Documentation

* New `docs/HowTo-Scaling.md` (scaled mode, roles, Redis, load balancer, upgrade from HA and back)
  and `docs/Scaling-Benchmarks.md` (load test usage and results); both in `mkdocs.yml` nav.
* `docs/Architecture.md` (roadmap phase 6, the stale alarm-column sentence), `docs/HowTo-Project-Runtimes.md`
  (alarms/scripts/scheduler per project), `docs/HowTo-High-Availability.md`, `docs/HowTo-Gateway.md`,
  `docs/Settings.md` (new keys), `docs/index.md` known limitations, `CHANGELOG.md`, `AGENTS.md` notes,
  `CONTRIBUTING.md` (`FUXA_TEST_REDIS`, load test).
