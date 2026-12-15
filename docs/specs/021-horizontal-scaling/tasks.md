# Tasks 021: Horizontal scaling

| | |
|---|---|
| Status | Approved 2026-12-15; implementation in progress |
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
| TASK-008 | Stage 1 docs and benchmark page | AC-1 | |
| TASK-009 | Schedulers in the project store (`schedulerstate`, one-time copy) | ADR-009, FR-24 | |
| TASK-010 | Alarm storage per project (`forProject`) | FR-23 | |
| TASK-011 | Project runtimes run alarms, notifications, scripts | FR-23, FR-24, AC-16 | |
| TASK-012 | Scheduler per project with `last_run` guard | FR-24, FR-25, AC-17 | |
| TASK-013 | REST and socket routing of alarms, scripts, scheduler by project | FR-23, FR-24, AC-16 | |
| TASK-014 | Stage 4 docs | — | |
| TASK-015 | Scaled mode init: roles, node id, checks, HA health in scaled mode | FR-9, FR-10, AC-7 | |
| TASK-016 | Bus (`ioredis`) and `memory-bus` test helper, `compose.redis.yml` | ADR-001 | |
| TASK-017 | Values on the bus: publish (worker), cache and dispatch (front), outage | FR-11, FR-15, AC-8, AC-11 | |
| TASK-018 | Commands and bus devices facade | FR-13, AC-9 | |
| TASK-019 | Live bridge and bus alarms facade, `run-script` | FR-11, AC-8 | |
| TASK-020 | Role wiring in the runtime (front without devices, worker without views) | FR-10, FR-11, FR-26 | |
| TASK-021 | Node registry (`fuxa_nodes`), `/api/scale/status` in scaled mode | FR-21, AC-6 | |
| TASK-022 | Shard leases, worker device filter, fencing | FR-16, FR-17, FR-19, AC-12, AC-13 | |
| TASK-023 | Coordinator | FR-18, FR-20, AC-12, AC-14 | |
| TASK-024 | Project lease for alarms, scripts, scheduler in scaled mode | FR-25, AC-17 | |
| TASK-025 | Gateways in scaled mode (forwarding, remote hub) | FR-14, AC-10 | |
| TASK-026 | Project changes on workers | FR-22, AC-15 | |
| TASK-027 | Scaled integration tests (PostgreSQL + Redis), upgrade HA ↔ scaled | AC-8…AC-18 | |
| TASK-028 | Scaling docs (`HowTo-Scaling.md`, Architecture, HA, Gateway, Settings, Known limitations) | — | |
| TASK-029 | Verify report | all | |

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

## TASK-009
1. **Given** `scheduler.db` with rows. **When** the server starts. **Then** the rows are in `schedulerstate` under the open project, the file is unchanged, and a second start doesn't copy again.
2. Schedulers saved, read, deleted per project, both store types; a project delete removes them; a storage switch carries them.

## TASK-010
1. **Given** two projects. **When** alarms are stored with `forProject(A)` and `forProject(B)`. **Then** each sees only its own state and history.

## TASK-011
1. **Given** A open and B in `runtimeProjects`. **When** B's alarm condition happens. **Then** B's alarm activates, is stored under B, runs its action; A untouched.
2. B's scripts run with B's tags; B's alarm status goes to B's room only.
3. Stopping B stops its managers.

## TASK-012
1. Schedulers of A and B run in their own projects.
2. **Given** `last_run` recorded for a slot. **When** another scheduler instance starts. **Then** that slot doesn't run again.

## TASK-013
1. REST alarms, ack, history, run script, scheduler with `?project=B` act on B; without → open project.
2. Sockets of a view with `?project=B` get B's alarms and ack B's alarms.

## TASK-014
`HowTo-Project-Runtimes.md`, Architecture (phase 3 limits), Known limitations, CHANGELOG.

## TASK-015
1. Scaled mode off: nothing of `runtime/scale` loaded beyond the check.
2. **Given** scaled mode with SQLite or Redis unreachable. **Then** logged, no processing, retried.
3. Role from settings and `FUXA_ROLE`; node id rules; `/api/ha/health` 200 on fronts.

## TASK-016
1. `memory-bus` and the Redis bus pass the same contract tests (values, last, events, commands with deadline, reply).
2. Redis down: commands reject at once; `up`/`down` events.

## TASK-017
1. A worker's values reach the views of two fronts.
2. A front starting late loads the last values, then follows the stream, without a gap.
3. Bus down: views get `connect-error` status, snapshot qualities bad; bus up: values flow without restart.

## TASK-018
1. A write on front A reaches the owner and the reply comes back.
2. A command past its deadline is not run; no owner → `no-owner`; bus down → `bus-unavailable`.
3. The facade has exactly the devices exports.

## TASK-019
1. Alarm status, device status, script console and `$setView` from a worker reach the views on the fronts, per project.
2. Alarm ack and run script from a front reach the project worker.

## TASK-020
1. Role `front`: no devices started, facades in place; role `worker`: no socket.io, no gateway hub; role `both`: everything with local shortcuts.
2. Scaled mode off: unchanged behaviour (existing suites).

## TASK-021
1. Nodes upsert their rows; dead nodes are not alive; `/api/scale/status` lists nodes, shards, project leases, `settingsDiffer`.

## TASK-022
1. Claim, renew, release, epoch as data-model §1 (PostgreSQL).
2. A worker that cannot renew stops its shards before expiry; never two owners (simulated devices).
3. The worker loads only its devices.

## TASK-023
1. Assignment spreads by tags within ±20 %, fewest moves, moved at most once per `rebalanceMinIntervalSec`; dead worker's shards reassigned at once.

## TASK-024
1. One worker per project runs its managers; on failure another takes over within the lease time; scheduler slot not run twice.

## TASK-025
1. A gateway connected to front A: values reach the owning worker and the views; backfill acked after storing; write from a view reaches the gateway.

## TASK-026
1. Device added, changed, removed in the editor: the right worker starts, restarts, stops it; the others keep running.

## TASK-027
Integration tests with `FUXA_TEST_PG` + `FUXA_TEST_REDIS` (2 fronts, 2 workers): AC-8, AC-9, AC-11 … AC-15, AC-17, AC-18.

## TASK-028
`docs/HowTo-Scaling.md` (nav), Architecture (phase 6), HA, Gateway, Settings, Known limitations, CHANGELOG, AGENTS.md notes, CONTRIBUTING (`FUXA_TEST_REDIS`, load test).

## TASK-029
`verify-report.md`: every AC with its evidence.
