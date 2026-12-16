# Scaling benchmarks

How much one bSCADA server carries, measured with the load test of spec 021 (`npm run loadtest`,
`tools/loadtest`). The numbers here are the **stage 1** reference: one server, before the scaled mode
(view and processing servers over Redis Streams) of [spec 021](specs/021-horizontal-scaling/prd.md).

## Method

The load test plays the plant and the operators against a real server:

* **Gateways**: simulated [gateways](HowTo-Gateway.md) connect to `<basePath>/gateway` with the real
  protocol. Each sends the snapshot of its devices, then every 100 ms a random share of its tags with a
  new value (about 1 % of the changes fall in the alarm range), and answers the writes.
* **Views**: socket.io clients with the real browser client, each subscribed to its own random set of
  tags. A view records, for every value it receives, the delay from the gateway's timestamp to its
  arrival.
* **Writes**: views write random tags; the gateway records the delay of each write.
* **Server health**: `GET /api/scale/health` every 10 s (event-loop delay, values in and out, history
  queue, dropped history samples, memory). A health request that takes more than 5 s counts as missed.
* **Project**: `--setup --replace-project` uploads a generated project: the devices of the gateways, history
  (DAQ) on every tag, one high-high alarm every 1 000 tags.

The measurement starts after the warm-up. The run **passes** when, over the whole measured period:

| Check | Limit |
|---|---|
| value delay p95 / p99 | ≤ 1 000 ms / ≤ 2 000 ms |
| server event loop p99 | ≤ 200 ms |
| history samples dropped | 0 |
| history queue | not growing past 10 000 |
| changes actually sent while measuring | ≥ 90 % of the target |
| value delays measured, view and gateway disconnects, missed health samples | > 0, 0, 0, 0 |

A run where the generator itself is overloaded (its event loop p99 above 100 ms) is marked invalid
(exit code 2): run the generator on another machine, or split it with `--part` / `--parts`.

## Stage 1 profile

| Parameter | Value |
|---|---|
| Tags | 30 000 in one project, 60 devices of 500 tags, 4 gateways |
| Changes | 3 000 per second (10 % of the tags per second) |
| Views | 50, each subscribed to 1 000 tags |
| Writes | 5 per second |
| History | every tag, on change, PostgreSQL DAQ storage |
| Duration | 180 s measured after 20 s warm-up |

```
cd server
npm run loadtest -- --url http://127.0.0.1:1881 --tags 30000 --devices 60 --gateways 4 --rate 0.1 \
    --views 50 --subscribe 1000 --writes 5 --duration 180 --warmup 20 --setup --replace-project \
    --profile stage1 --out ../loadtest-report
```

(with security enabled add `--key <api key>`, or `--user` / `--password`.)

## Results

Machine: laptop, Intel Core i7-1065G7 (4 cores, 8 threads), 8 GB RAM, Windows 11, Node.js 22.
Server, generator and PostgreSQL 16 (Docker) on the **same** machine, so the server had less than the
whole machine. Server started with `--max-old-space-size=4096`, security off, project store SQLite,
DAQ storage PostgreSQL. 2026-12-15.

| | Before spec 021 (3e11f143) | Stage 1 (fe3f12dc + verdict fix) |
|---|---|---|
| Verdict | **FAIL**: the server stops answering (120 s run) | **PASS** |
| Changes applied while measuring | 27/s (1 % of 3 000): the gateways' sockets stalled | 2 811/s (94 % of 3 000) |
| Value delay p50 / p95 / p99 | about 24.7 s for every value measured | 118 / 193 / 567 ms |
| Value delay max | 24.7 s, then no value at all | 2 106 ms |
| Values delivered to the views | a backlog in the first 30 s, then none | 4 861/s in 356 messages/s |
| Write delay p95 | no write reached the gateway | 247 ms |
| Server event loop p99 | not readable (no health endpoint, then no answer) | 71 ms |
| History written / dropped | not measured | 2 827 samples/s / 0 |
| Server memory (RSS) | not measured | 426 MB |
| View / gateway disconnects | 0 / 0 | 0 / 0 |

**Before spec 021** the server was overwhelmed within the warm-up: the delay of the values reached about
25 s, then it stopped answering HTTP and socket requests altogether. Every value event of a device went to
every view of the project and was filtered per view, with every value of the device: with 60 devices of
500 tags and 50 views that is several million tag checks per second on one thread.

**Stage 1** carries the profile with a large margin on the delay and the event loop: values go only to the
views subscribed to their tags, grouped per view every 100 ms (`liveValues.windowMs`), a tag whose value and
time did not change is not sent again, the history is written in batches (one `unnest` insert per batch on
PostgreSQL) and the alarms are checked only when their tag changed.

### Observations

* **The generator sends 94 % of the target**, not 100 %: it rounds the changes per gateway and per tick down.
  The verdict accepts 90 %.
* **Values in: about 280 000 per second for 2 800 changes.** A gateway device on the main server
  (`gatewayproxy`) emits all the values of the device at each change, as the other drivers do; the dispatcher
  drops the unchanged ones per view. This costs CPU on the server and is the next thing to reduce for larger
  projects (emit only the changed tags).
* **What the load test does not cover: the values of the field drivers.** The values come through gateways,
  whose device on the main server (`gatewayproxy`) emits them as an object `{ tagId: value }`. Modbus, S7,
  EtherNet/IP, HTTP and most other drivers emit them as an array indexed by tag id (its `length` is 0). A
  dispatcher that read that array as a list sent nothing to the views while this test passed (fixed on
  2026-12-15). The regression tests of the dispatcher, of the runtime with socket.io and of the scaled-mode bus
  now send the values in the drivers' shape.
* **The delay p99 (567 ms) and max (2.1 s)** come from pauses of the server (garbage collection, project
  upload during the warm-up) and from the generator sharing the machine.

## Reproducing

1. Start PostgreSQL for the DAQ (`server/test/compose.postgres.yml`) or use SQLite (`daqstore.type`).
2. Start a server on a test folder (`node main.js --userDir <folder>`) with the DAQ storage set, security off
   (or an API key).
3. Run the command above; the report is in `--out` (`report.md`, `report.json`).
4. Compare `report.json` with the numbers here. Run the generator on another machine for numbers of the server
   alone.
