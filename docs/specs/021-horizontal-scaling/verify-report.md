# Verify report 021: Horizontal scaling

Date: 2026-12-15. Result: **amber**. Every functional criterion has test evidence. The load criteria of the
scaled mode (AC-2 at 100 000 tags, AC-8, AC-10, AC-11, AC-13, AC-14, AC-20) need a multi-machine cluster: they are
**partial**, and closure depends on approving [ADR-010](adr/ADR-010-load-acceptance-on-a-cluster-deferred.md)
(tech debt). Verification gate: **approved** 2026-12-15 by the project owner, with ADR-010 accepted.

Commits: `acccac61` (spec), `c6f37fa6`, `d09108cb`, `b442d16c`, `6674b660`, `1c51bcd5`, `84d65273`, `f5822a55`,
`fe3f12dc`, `74663d62` (stage 1), `fb72cb4b`, `04180fea` (stage 4), `9a939c93`, `8156082b`, `f0c3fc91` (stage 2),
`55953340` (stage 3 and wiring), `0f90739a` (docs), this report.

## Deviations from the earlier artifacts

Recorded as notes in `tasks.md`:

* **Open project only.** The scaled mode runs the open project; `runtimeProjects` is ignored in scaled mode and
  logged. Stage 4 (alarms, scripts, schedulers per running project) works without scaled mode.
* **No spread rule** across fronts for gateways: a gateway connects to any front through the load balancer.
* **Backfill acknowledgement unchanged**: a gateway's backfill is acknowledged when the front has received it,
  not when the worker has stored it.
* **History by owner** (ADR-008): each worker writes the history of its devices; the bus carries live data only.

## Defect found after the verification (2026-12-15)

On a real project no tag value reached the views. The drivers emit `device-value:changed` with an array indexed
by tag id (`varsValue = []; varsValue[tagId] = ...`, length 0). `value-dispatcher.js` and `bus.encodeValues`
took an array as a list of values and sent nothing. The tests and the load test only emitted plain objects, so
they passed. Fixed: both read the values with `Object.values`. Regression tests send the drivers' shape:
`test/runtime/valueDispatcher.test.js`, `test/integration/valueWindow.test.js`, `test/scale/bus.test.js`.
All three fail without the fix. Checked against a real Modbus TCP PLC: the value reaches a subscribed socket at
every poll.

## Test runs

| Suite | Result |
|---|---|
| Server, full suite with `FUXA_TEST_PG` and `FUXA_TEST_REDIS` (Windows, Node 22.23.3) | 2083 passing, 2 pending, 0 failing (after the fix of 2026-12-15 below) |
| `test/scale/cluster.test.js` (2 fronts, 2 workers, gateways), memory only, 5 runs in a row | 12 passing each time |
| `test/scale/cluster.test.js` on Redis + PostgreSQL | 21 passing |
| Client `node --test test/*.test.cjs` | 194 passing, 0 failing |
| Load test, one server, stage 1 profile (30 000 tags, 3 000 changes/s, 50 views × 1 000 tags) | PASS: value delay p95 193 ms, event loop p99 71 ms (`docs/Scaling-Benchmarks.md`) |

## Acceptance criteria

| AC | State | Evidence |
|---|---|---|
| AC-1 load test, values of FR-2, verdict, baseline | pass | `loadtest.test.js` › *AC-1: measures the delay, reads the server health and writes the reports*, *fails the verdict above the targets…*, *fails a stalled server…*. Baseline before and after stage 1 in `docs/Scaling-Benchmarks.md`. |
| AC-2 only subscribed tags; CPU independent of unsubscribed tags | partial | `valueDispatcher.test.js` › *AC-2: sends to each socket only its subscribed tags of its room*, *AC-2: does no per-socket work for tags nobody subscribed to*. The CPU measurement at 100 000 tags with 10× unsubscribed tags was not run (stage 1 benchmark at 30 000 tags only): ADR-010. |
| AC-3 window 100 ms, latest value, history on every change, window 0 | pass | `valueDispatcher.test.js` › *AC-3: groups the window…*, *AC-3: a tag changing 50 times per second reaches a view about 10 times per second*, *AC-3: window 0 sends every change at once*; `valueWindow.test.js` › *AC-3: a vb=1 client gets one batch per window…*. History is written per change through the DAQ queue (`daqQueue.test.js`). |
| AC-4 every sample once per backend; backend stopped → bounded queue, counted, resumes | pass | `daqQueue.test.js` › *AC-4: drops the oldest beyond maxSamples, counts and logs…*, *AC-4: keeps a failed batch and writes it when the backend is back*; `daqBatchBackends.test.js` › SQLite *AC-4: maps new tags and stores every value…*, PostgreSQL real *AC-4: stores the rows of the batch equal to the old path*, InfluxDB and QuestDB batch writes. TDengine falls back to `addDaqValues`. Load test history written 2 827/s, 0 dropped. |
| AC-5 alarms on change equal to the old evaluation | pass | `alarmsOnChange.test.js` › *AC-5: same states, history writes and actions as checking every alarm at every tick*. |
| AC-6 health API per process, device owners in scaled mode, admin only | pass | `metricsAndHealth.test.js` › *AC-6: gives the health to an admin only*, *AC-6: status without scaled mode lists this server only*, *status in scaled mode comes from the scale module*; `cluster.test.js` › *TASK-021, AC-6: the status lists the nodes, the shards with owner and target, the project lease*. |
| AC-7 SQLite or no Redis → logged, no processing; default role both | pass | `scaleInit.test.js` › *SQLite project store: logged, not ready, checked again*, *Redis unreachable: logged, retried, ready once it answers…*, *reads the role from the settings, FUXA_ROLE wins only in scaled mode* (default `both`), runtime *processes nothing while the checks fail, starts when they pass*; `roles.test.js` (front, worker, both). |
| AC-8 2 fronts show the same; reconnection within 10 s | partial | `cluster.test.js` › *AC-9, AC-11: a value read on a worker reaches the views of both fronts…*, *AC-16, AC-17: … its alarms reach the fronts*; edits reach every server through the store's NOTIFY (spec 001/003 tests). The socket.io client reconnects with its subscriptions (unchanged); the 10 s reconnection through a real load balancer was not measured: ADR-010. |
| AC-9 write to a device owned behind another front; timeout; permission | pass | `cluster.test.js` › *AC-11: a write from a front reaches the owner of the device; the new value comes back*; `busDevices.test.js` › *AC 1: a write on the front reaches the owner…*, *AC 2: no owner → no-owner; bus down → bus-unavailable at once; a late command is not run*; `bus.test.js` › *commands: no reply before the deadline is a timeout, and a command past its deadline is never run*. Write permission is checked by the front's socket and REST handlers before the facade is called (unchanged, spec 012 tests). |
| AC-10 gateway fails over between fronts, backfill once, no Redis from the gateway | partial | `cluster.test.js` › Gateways in scaled mode: *the events of a gateway connected to a front reach the hub of the owning worker*, *a write from the worker reaches the gateway through the front it is connected to*, *the gateway disconnects: the bus no longer names the front*; the gateway only speaks to the fronts (no Redis). Reconnection to another URL and backfill deduplication against DAQ are covered by the existing gateway tests (`gatewayFailover.test.js`, spec 016/019). The failover between two real front servers was not run end to end: ADR-010. |
| AC-11 Redis down 2 min: editor and API work, stale values, writes fail; resumes; history without gap | partial | `values.test.js` › *AC 3: bus down → devices disconnected and values bad; bus up → values flow again without restart*; `bus.test.js` › *commands and writes reject at once with bus-unavailable; down and up events; readers go on*. History does not go through Redis (ADR-008): each worker writes its own devices' history. The 2-minute outage on a running cluster was not run: ADR-010. |
| AC-12 one owner per device, ±20 % with 4 workers and 100 devices, rebalance on join, network cut | pass | `shards.test.js` › *AC-12: 4 workers and 100 devices within ±20 % each; a fifth worker gets devices until the spread is even*, *AC-12: a worker that cannot renew stops its shards before the lease expires; never two owners*; `cluster.test.js` (memory and real) checks `overlaps()` of the simulated devices is empty after a crash. |
| AC-13 worker killed under load: takeover, views connected, no duplicate history | partial | `cluster.test.js` › *AC-12, AC-14: a worker crashes: the other worker takes its shards and the project managers; values flow again* (memory and Redis + PostgreSQL, views stay connected to the fronts, no two owners at any moment so no sample is written twice). Under load: not run, ADR-010. |
| AC-14 throughput with 4 workers ≥ 1.6 × with 2 | partial | Not measured: needs a cluster, ADR-010. The design gives each worker only its own shards' devices and history. |
| AC-15 device added, changed, removed in scaled mode | pass | `cluster.test.js` › *AC-15: a device added, changed and removed in the editor: only its owner starts, restarts or stops it* (memory and real); `shards.test.js` › *syncDevices: a device added to a held gateway shard is reported*. |
| AC-16 alarms of project B in `runtimeProjects`, with and without scaled mode | pass without scaled mode; scaled mode: open project only | `projectRuntimeManagers.test.js` › *B's alarm activates, is stored under B and runs B's action; A untouched*; `alarmStorageForProject.test.js`; `projectManagers.test.js` › *alarms: ?project=b reads and acks the alarms of B…*. In scaled mode the open project's alarms run on the project worker and reach the fronts (`cluster.test.js` › *AC-16, AC-17…*, `liveBridge.test.js` › *AC 2: acknowledgement, clear, history and run script from a front run on the worker*); `runtimeProjects` is not run in scaled mode (deviation). |
| AC-17 schedulers per project; takeover without a double run | pass (open project in scaled mode) | `schedulerPerProject.test.js` › *the schedulers of A and B run in their own projects (AC 1)*, *a slot recorded in last_run does not run again on another instance (AC 2)*, PostgreSQL *two servers claiming the same slot at once: exactly one runs it*; `shards.test.js` › *AC-17: one worker runs the project managers; on failure another takes over after the lease time*; `cluster.test.js` crash test (the project managers move). |
| AC-18 HA pair → scaled → HA pair, project data unchanged | pass | `control.test.js` › *HA pair → scaled → HA pair: the lease row is shared, only fuxa_ tables are added, the project data is unchanged* (PostgreSQL). HA without Redis: the spec 004 suites (`haLease`, `haRuntime`, `pgLease`) pass unchanged. |
| AC-19 tags without read permission never sent; keys on every front | pass | `valueDispatcher.test.js` › *AC-19: never sends a tag the socket may not read*, *sends nothing to a socket whose read filter fails*; fronts use the same dispatcher for bus values (`values.test.js`). Fronts are stateless: tokens and API keys are verified against the shared users store (unchanged suites). |
| AC-20 targets of PRD §6 on the reference setup | partial | One server passes the stage 1 targets (`docs/Scaling-Benchmarks.md`). The scaled mode on the reference setup: not run, ADR-010. |
| AC-21 suites with and without `FUXA_TEST_PG` | pass | Runs above (with `FUXA_TEST_PG` and `FUXA_TEST_REDIS`; without them the database tests skip). |

## Docs

`docs/HowTo-Scaling.md` (new sections: roles and shards, gateways, project changes, HA ↔ scaled, status),
`docs/Scaling-Benchmarks.md`, `docs/Architecture.md` (phase 6), `docs/HowTo-High-Availability.md`,
`docs/HowTo-Gateway.md` (Scaled mode), `docs/Settings.md`, `docs/index.md` (Known limitations: scaled mode not yet
measured on a cluster, open project only, `$getDevice` on fronts, backfill acknowledgement), `CONTRIBUTING.md`,
`CHANGELOG.md`, `AGENTS.md`.
