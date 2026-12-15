# PRD 021: Horizontal scaling — one project with 100 000 tags on several servers

| | |
|---|---|
| Status | Approved 2026-12-15 with the targets of section 6 and the proposals of section 7 (100 ms window; history buffer bound as the gateway backfill; delivery order stage 1, 4, 2, 3) |
| Requested by | Project owner, 2026-12-15 (intent approved 2026-12-15, open questions with the proposed answers) |
| Intent | [intent.md](intent.md) |

## 1. Problem

All the central work of a project runs in one server process: it reads or receives every
value, sends it to every browser, writes the history, checks the alarms and runs the scripts.
High availability (spec 004) adds standby servers that do nothing until the active one fails,
so adding servers adds redundancy but no capacity. A plant with about 100 000 tags in **one**
project is limited by what one process can do, and that limit has never been measured.

Besides, alarms, scripts and the scheduler run only for the open project: the other running
projects (`runtimeProjects`, spec 002) show live values but have no alarms and no scripts.

## 2. Goal

1. The capacity of FUXA-B is **measured** with a repeatable load test, and published.
2. One server handles **more tags** than today, with the same behaviour.
3. With a new **scaled mode**, one project is spread over several servers: front servers that
   are all active serve the browsers, and workers share the project's devices and processing.
   Capacity grows by adding servers. The servers exchange values and commands through
   **Redis Streams** (owner decision).
4. **Alarms, scripts and the scheduler run for every running project**, with or without the
   scaled mode.
5. An install without the scaled mode behaves as today and needs nothing new.

The work is delivered in **four stages**, each shippable and verified on its own:
stage 1 (measurement and one-server improvements), stage 2 (bus and active front servers),
stage 3 (workers and shards), stage 4 (alarms, scripts and scheduler per running project).

## 3. Functional requirements

### Stage 1 — measurement and one server

| ID | Requirement |
|---|---|
| FR-1 | A **load test** can be run from the repository against a FUXA-B install (one server or the scaled mode). It simulates N tags on D devices, a share of them changing R times per second, M connected views each subscribed to S tags, and optionally writes. N, D, R, M, S and the duration are parameters. It needs no real device. |
| FR-2 | The load test reports, for the whole run and per server process: CPU and memory, event-loop delay (p50/p99), **value delay** from the simulated device to the browser (p50/p95/p99), values delivered per second, history samples written per second, the history queue length, and lost or dropped values and samples. It ends with pass or fail against the targets of section 6. |
| FR-3 | A changed value is sent only to the views that subscribed to its tag (and may read it, spec 012). The work of the server for a change does not grow with the number of tags a view did not subscribe to. |
| FR-4 | The changes sent to a view are **grouped**: within a short window (a setting, default 100 ms) the changes of all devices are sent together, and only the latest value of each tag in the window is sent. The window applies only to what the views display: history, alarms and scripts see every value as today. With the window set to 0 every change is sent at once, as today. |
| FR-5 | History samples are written **in batches** on every DAQ backend (SQLite, PostgreSQL, InfluxDB, QuestDB, TDengine). The rules deciding which samples are stored (on change, interval, deadband) do not change. |
| FR-6 | The history write queue is bounded (a setting). Live values, alarms and scripts never wait for history. When the queue is full, the oldest samples are dropped; the dropped samples are counted, logged once per minute at most, and shown in the health information (FR-8). |
| FR-7 | Alarms are checked when the value of their tag changes, plus at the moments where a time condition (delay, timeout) can change their state. The alarm states, history entries and actions are the same as today for the same sequence of values. |
| FR-8 | The **health information** of a server (and of each worker, stage 3) shows: values received and sent per second, value delay, history queue length and dropped samples, event-loop delay, connected views. It is readable by an administrator through the REST API. |

### Stage 2 — scaled mode, bus and active front servers

| ID | Requirement |
|---|---|
| FR-9 | The **scaled mode** is off by default. It is switched on with settings that name the Redis server(s) (standalone or Sentinel; address, credentials, TLS). It requires the PostgreSQL project store; a server with scaled mode on and a SQLite store or an unreachable Redis at the first start logs why and does not start processing. |
| FR-10 | In scaled mode a server process has a **role**: front, worker, or both (the default, so a single process can run the scaled mode). The role is a setting and can be given by an environment variable, like the gateway role. |
| FR-11 | **All front servers are active.** Each one serves the editor, the views, the REST API, the socket connections and the gateway hub. A view connected to any front server receives the same live values, device status, alarms, presence and project changes. A front server keeps no state that a browser would lose when it reconnects to another front server; only an open connection is bound to its server. |
| FR-12 | When a front server stops or fails, its views reconnect to another front server and continue **without reloading the page**, and their subscriptions are restored. |
| FR-13 | A **write** (from a view, the REST API, Node-RED, a script) accepted on any front server, after the same permission checks as today, reaches the process that owns the device, and its result or error comes back to the caller. A write that cannot be delivered within a timeout (a setting) fails with an error; it is never carried out later. |
| FR-14 | **Gateways** connect to any front server, with the list of server URLs they already accept (spec 004), and fail over between them. Their values, status and backfill reach the bus; writes and browse reach the gateway through the front server it is connected to. Redis is never exposed to the plant network. |
| FR-15 | When **Redis is unreachable**: front servers keep serving the editor, the views and the REST API; views show the values as stale (bad quality) instead of old values as current; writes fail with an error; workers keep reading the devices and keep **writing their history** as usual (history never depends on Redis, ADR-008). When Redis is back, everything resumes **without a restart**. |

### Stage 3 — workers and shards

| ID | Requirement |
|---|---|
| FR-16 | The devices of the project are the **unit of sharing**: each device is owned by exactly one worker at a time, which reads it, runs its scale scripts, writes its history and carries out its writes. The devices read through one gateway are owned together by one worker. |
| FR-17 | Ownership is held by a **lease** in the project store (as in spec 004). A device is never read or written by two workers at the same time, also during a takeover or a network split: a worker that lost its lease stops before another one starts. |
| FR-18 | The devices are **spread** over the workers that are running, by the number of tags. When a worker joins or leaves, devices move so that the spread stays even, moving as few devices as possible. A device is never moved more often than once per minute. |
| FR-19 | When a worker **fails**, its devices are owned and read again by the other workers within the takeover time (section 6). The views stay connected and see the values again; the history has no duplicate samples for the takeover. |
| FR-20 | Adding a worker **adds capacity**: the maximum sustained change rate grows with the number of workers (target in section 6). |
| FR-21 | An administrator can see, through the REST API: the front servers and workers of the store, their role and health (FR-8), and which worker owns which device. |
| FR-22 | Project changes made in the editor (device added, removed, changed) reach the owning workers and are applied without restarting the other devices, as with the external changes of today. |

### Stage 4 — alarms, scripts and scheduler per running project

| ID | Requirement |
|---|---|
| FR-23 | **Alarms** are evaluated for every running project (the open project and `runtimeProjects`), with their own state, history, acknowledgement and actions (including notifications), stored under that project (spec 007). The alarm views of a project opened with `?project=<name>` show that project's alarms. This holds with and without the scaled mode. |
| FR-24 | **Scripts and the scheduler** run for every running project. A script runs in the context of its project: the tag, view and alarm functions (`$getTag`, `$setTag`, …) refer to that project. With and without the scaled mode. |
| FR-25 | In scaled mode, the alarms, scripts and scheduler of a project run on **one worker per project** at a time (a lease per project). That worker reads the current values of all the project's devices from the bus and sends writes to the owning workers (FR-13). When it fails, another worker takes them over within the takeover time; a scheduled event is not run twice for the same time. |

### Throughout

| ID | Requirement |
|---|---|
| FR-26 | **Without scaled mode** nothing changes for the user: one server, or an active/standby pair (spec 004), no Redis, the same settings, except the one-server improvements of stage 1 and the per-project alarms, scripts and scheduler of stage 4. |
| FR-27 | **Upgrade**: an active/standby pair moves to the scaled mode by adding the Redis settings and restarting its servers, and back by removing them. The project data is not migrated or changed. |
| FR-28 | **Security** is unchanged: the same authentication and permissions on every front server, tag read permissions (spec 012) applied before a value is sent to a view, API keys and gateway keys accepted on every front server. Values travel to Redis only over the configured (optionally TLS, authenticated) connection. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1, FR-2) | **Given** a server of the current release. **When** the load test runs with the stage 1 target parameters. **Then** it reports every value of FR-2 and a pass/fail verdict, and the baseline numbers are recorded in the docs. |
| AC-2 (FR-3) | **Given** 100 000 tags and views subscribed to 1 000 tags each. **When** values change. **Then** each view receives only its subscribed tags, and the server CPU per change does not grow when the number of unsubscribed tags is multiplied by 10 (measured). |
| AC-3 (FR-4) | **Given** a tag changing 50 times per second and the 100 ms window. **When** a view is subscribed to it. **Then** the view gets about 10 updates per second carrying the latest value, while the history (on change) stores every change. **Given** the window set to 0, **then** every change is sent. |
| AC-4 (FR-5, FR-6) | **Given** each DAQ backend. **When** the load test runs at the stage 1 rate. **Then** every sample is stored once and the queue does not grow; **when** the backend is stopped, **then** live values continue, the queue fills to its bound, the dropped samples are counted and shown in the health information, and storing resumes when the backend is back. |
| AC-5 (FR-7) | **Given** alarms with levels, delays and bitmasks. **When** the same sequence of values is played against the old and the new evaluation. **Then** the states, history entries and actions are the same. |
| AC-6 (FR-8, FR-21) | **When** an administrator reads the health API (one server, then scaled mode). **Then** it shows the values of FR-8 per process and, in scaled mode, the device owners; a non-administrator is refused. |
| AC-7 (FR-9, FR-10) | **Given** scaled mode on with a SQLite store, or Redis unreachable at the first start. **Then** the server logs the reason and does not process. **Given** PostgreSQL and Redis. **Then** processes start in the configured role, and the default role is both. |
| AC-8 (FR-11, FR-12) | **Given** 2 front servers behind a load balancer and views spread over both. **When** a value changes, an alarm activates, a user edits a view. **Then** views on both servers show it. **When** one front server is stopped, **then** its views reconnect to the other within 10 s, without page reload, with their subscriptions. |
| AC-9 (FR-13) | **Given** a view on front server A and the device owned by a worker behind front server B. **When** the user writes a tag. **Then** the device receives the value and the view gets the result; **when** the owner is unreachable, **then** the write fails with an error after the timeout and is not carried out later. A user without write permission is refused on A. |
| AC-10 (FR-14) | **Given** a gateway with the URLs of 2 front servers. **When** its front server is stopped. **Then** it connects to the other one, values continue, and the backfill of the gap is stored once. Redis is not reachable from the gateway's network in the test setup. |
| AC-11 (FR-15) | **When** Redis is stopped for 2 minutes and started again. **Then** during the outage the editor and REST API work, views show stale quality, writes fail; afterwards, values flow again without restart, and the history of the whole outage is stored with no gap. |
| AC-12 (FR-16, FR-17, FR-18) | **Given** 4 workers and 100 devices. **Then** each device has exactly one owner and the tags are spread within ±20 % per worker. **When** a worker is added, **then** devices move to it until the spread is even again. **When** the network of a worker is cut, **then** no device is read by two workers at any moment (checked on the simulated devices). |
| AC-13 (FR-19) | **When** a worker is killed under load. **Then** its devices are read again by other workers within the takeover time, views stay connected, and no history sample is stored twice. |
| AC-14 (FR-20) | **When** the load test finds the maximum sustained change rate with 2 workers and then with 4. **Then** the rate with 4 is at least 1.6 × the rate with 2. |
| AC-15 (FR-22) | **When** a device is added, changed and removed in the editor in scaled mode. **Then** it is owned, restarted or released by the right worker, and the other devices keep running. |
| AC-16 (FR-23) | **Given** project A open and B in `runtimeProjects`, both with alarms. **When** B's alarm condition happens. **Then** B's alarm activates, is stored under B, triggers its action, is shown and acknowledged in B's views (`?project=B`), and A's alarms are untouched. With and without scaled mode. |
| AC-17 (FR-24, FR-25) | **Given** A and B each with a scheduled script that writes a tag. **Then** each runs in its own project with its own tags. **In scaled mode, when** the worker holding B's lease is killed, **then** another worker runs B's scripts within the takeover time, and no scheduled run happens twice. |
| AC-18 (FR-26, FR-27) | **Given** an active/standby pair (spec 004). **Then** it works as before without Redis. **When** the Redis settings are added and the servers restarted, **then** it runs in scaled mode with the same project; **when** they are removed, **then** it is again an active/standby pair. The project data is unchanged in both moves. |
| AC-19 (FR-28) | **Given** a user without read permission on some tags. **When** connected to any front server. **Then** those tags are never sent to that user. API and gateway keys work on every front server. |
| AC-20 (targets) | The load test passes the targets of section 6 on the reference setup, and the numbers are published in the docs. |
| AC-21 (regression) | The server and client suites pass, with and without `FUXA_TEST_PG`. |

## 5. Non-goals

* Splitting the tags of one device across workers: one device is the smallest unit.
* Running a project's alarms or scripts on several workers at once.
* Recipes and reports for the other running projects: as today, only for the open project.
* Redis for installs without scaled mode; installing or running Redis (the administrator
  provides it); Redis Cluster (standalone and Sentinel are supported).
* Scaled mode on the SQLite project store.
* A new historian or new DAQ backend; only the write path changes.
* Changes to the gateway side of the plant: gateways keep opening the connection outwards.
* An editor page for the workers and shards: the information is in the REST API (FR-21).
* Moving devices to a chosen worker by hand.

## 6. Decisions on the open questions of the intent (approved 2026-12-15)

1. **Targets** (proposed numbers, on a reference setup of 4 vCPU and 8 GB per process host,
   PostgreSQL DAQ):

   | | One server (stage 1) | Scaled mode (stage 3) |
   |---|---|---|
   | Tags | 30 000 | 100 000 |
   | Changes per second | 10 % of the tags (3 000/s) | 10 % of the tags (10 000/s) |
   | Views × subscribed tags | 50 × 1 000 | 200 × 2 000 |
   | Setup | 1 server | 2 front, 4 workers, Redis, PostgreSQL |
   | Value delay to the view | p95 ≤ 1 s, p99 ≤ 2 s | p95 ≤ 1 s, p99 ≤ 2 s |
   | Event-loop delay | p99 ≤ 200 ms | p99 ≤ 200 ms per process |
   | History | every sample stored, queue does not grow over 1 h | same |
   | Takeover | — | ≤ 30 s after a worker fails |
   | Front server failover | — | views reconnected ≤ 10 s |
   | Scaling | — | 4 workers ≥ 1.6 × the rate of 2 |

2. **Shard unit**: one device; the devices of one gateway together (FR-16).
3. **Scripts across shards**: one worker per project runs its scripts and scheduler, reading the
   values from the bus and writing through the owners (FR-25).
4. **Alarms**: on the same worker as the project's scripts (one per project, FR-25), fed by
   the bus, so the history stays in order.
5. **Gateways**: connect to the front servers; Redis stays inside the server network (FR-14).
6. **Spec 004**: active/standby stays for installs without Redis; the scaled mode replaces it
   when Redis is configured (FR-26, FR-27).
7. **Redis**: standalone and Sentinel; during an outage values are stale, writes fail, history
   is buffered (FR-15).
8. **Delivery**: one spec, four stages, each verified on its own (section 2).
9. **Upgrade**: by settings and restart, both ways, no data migration (FR-27).

## 7. Open questions

1. **Grouping window default** (FR-4): 100 ms is proposed. A shorter window gives faster updates
   on screen, a longer one less load.
2. **History buffer during a Redis outage** (FR-15): no longer needed. History is written by
   the device owner straight to DAQ and never passes through Redis (plan ADR-008, approved
   2026-12-15), so an outage leaves no gap.
3. **Order of stage 4**: stage 4 (per-project alarms, scripts, scheduler) doesn't depend on
   the scaled mode for one server. Proposed: deliver it right after stage 1, before stages
   2 and 3, so its value comes early and stage 3 builds on it.
