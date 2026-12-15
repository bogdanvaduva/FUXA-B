# Data model 021: Horizontal scaling

| | |
|---|---|
| Status | Approved 2026-12-15 (with ADR-009) |
| Design | [design.md](design.md) |

## 1. PostgreSQL control plane (project store schema, scaled mode only)

Created with `CREATE TABLE IF NOT EXISTS` by `runtime/scale` at start, in the schema of the project
store (like `fuxa_ha_lease`, spec 004). Outside `TableType`: not copied by a storage switch, not
project data. All times use the database clock (`now()`).

### `fuxa_nodes`

| Column | Type | Notes |
|---|---|---|
| `node` | `text PRIMARY KEY` | node id (design §1) |
| `role` | `text NOT NULL` | `front`, `worker`, `both` |
| `started_at` | `timestamptz NOT NULL` | |
| `last_seen` | `timestamptz NOT NULL` | heartbeat; alive if `> now() - 3 × heartbeat` |
| `projects` | `jsonb NOT NULL` | `[ { id, name } ]` running on this node |
| `settings_key` | `text NOT NULL` | sha1 of the shared settings (design §5.1) |
| `health` | `jsonb NOT NULL` | `metrics.snapshot()` |
| `gateways` | `jsonb NOT NULL DEFAULT '[]'` | gateway ids connected to this front |

Heartbeat:
```sql
INSERT INTO fuxa_nodes (node, role, started_at, last_seen, projects, settings_key, health, gateways)
VALUES ($1, $2, $3, now(), $4, $5, $6, $7)
ON CONFLICT (node) DO UPDATE SET role = EXCLUDED.role, last_seen = now(), projects = EXCLUDED.projects,
  settings_key = EXCLUDED.settings_key, health = EXCLUDED.health, gateways = EXCLUDED.gateways;
```
Rows not seen for 1 h are deleted by the coordinator.

### `fuxa_shard_lease`

| Column | Type | Notes |
|---|---|---|
| `project_id` | `integer NOT NULL` | `0` for the coordinator row |
| `shard` | `text NOT NULL` | `d:<deviceId>`, `gw:<gatewayId>`, `coordinator` |
| `owner` | `text` | node, `NULL` = released |
| `expires_at` | `timestamptz NOT NULL` | |
| `epoch` | `bigint NOT NULL DEFAULT 1` | +1 at every change of owner |
| | `PRIMARY KEY (project_id, shard)` | |

Claim (succeeds only when free, expired or already mine):
```sql
INSERT INTO fuxa_shard_lease (project_id, shard, owner, expires_at)
VALUES ($1, $2, $3, now() + make_interval(secs => $4))
ON CONFLICT (project_id, shard) DO UPDATE
  SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at,
      epoch = fuxa_shard_lease.epoch + CASE WHEN fuxa_shard_lease.owner IS DISTINCT FROM EXCLUDED.owner THEN 1 ELSE 0 END
  WHERE fuxa_shard_lease.owner = EXCLUDED.owner OR fuxa_shard_lease.owner IS NULL OR fuxa_shard_lease.expires_at < now()
RETURNING epoch;
```
Renew all: `UPDATE fuxa_shard_lease SET expires_at = now() + make_interval(secs => $2) WHERE owner = $1 RETURNING project_id, shard, epoch;`
(a held shard missing from the result is lost → stopped at once).
Release: `UPDATE fuxa_shard_lease SET owner = NULL, expires_at = now() WHERE project_id = $1 AND shard = $2 AND owner = $3;`

### `fuxa_shard_assignment`

| Column | Type | Notes |
|---|---|---|
| `project_id` | `integer NOT NULL` | |
| `shard` | `text NOT NULL` | |
| `target` | `text` | node, `NULL` = unassigned |
| `weight` | `integer NOT NULL` | tag count |
| `moved_at` | `timestamptz NOT NULL DEFAULT now()` | last change of `target` |
| | `PRIMARY KEY (project_id, shard)` | |

### `fuxa_ha_lease` (existing, spec 004)

Unchanged. In scaled mode it is the **project lease** (design §5.4): one row per running project,
owner = the worker running the project's alarms, notifications, scripts and scheduler.

### `GET /api/scale/status`

```json
{
  "enabled": true, "node": "front-a",
  "nodes": [ { "node": "w1", "role": "worker", "alive": true, "lastSeen": "…", "startedAt": "…",
               "projects": [ { "id": 1, "name": "plant" } ], "settingsDiffer": false,
               "gateways": [], "health": { … } } ],
  "shards": [ { "projectId": 1, "shard": "gw:plant-1", "owner": "w1", "target": "w1",
                "epoch": 3, "weight": 25000, "expiresAt": "…" } ],
  "projectLeases": [ { "projectId": 1, "owner": "w2", "expiresAt": "…" } ]
}
```

## 2. Schedulers in the project store (stage 4, ADR-009)

Today the schedulers live in a local SQLite file `<workDir>/scheduler.db` (table `schedulers`:
`id`, `data`, `created_at`, `updated_at`), on each server and without project. They move into the
project store, like the alarm state in spec 007, so every server of a store and every worker sees
them.

New project table `schedulerstate` (a `TableType`, scoped by `project_id`, copied by a storage switch,
deleted with the project), in both store types:

| Column | Type | Notes |
|---|---|---|
| `project_id` | integer | as every project table |
| `id` | text | scheduler id; `PRIMARY KEY (project_id, id)` |
| `data` | text | JSON, as the `data` column today |
| `last_run` | text | JSON `{ "<eventKey>": <slot time ms> }`: the last slot each event ran for (takeover guard, design §5.4) |
| `created_at`, `updated_at` | text (ISO) | |

One-time copy: at the first start with the new code, the rows of `scheduler.db` are copied under the
open project (`last_run` empty); marker `scheduler-copied` in `storemeta`, set only after success;
the old file is left untouched (same rules as spec 007 FR-3). `scheduler.db` is not read afterwards.

## 3. Redis data plane (scaled mode only)

`<p>` = `scale.redis.prefix` (default `fuxa`). One logical database.

| Key | Type | Content | Bound |
|---|---|---|---|
| `<p>:p:<projectId>:values` | stream | per entry: `d` deviceId, `n` node, `e` shard epoch, `v` JSON `[[tagId, value, timestampMs, quality], …]` | `MAXLEN ~ streamMaxLen.values` |
| `<p>:p:<projectId>:last` | hash | field tagId → JSON `[deviceId, value, timestampMs, quality]` | one field per tag |
| `<p>:p:<projectId>:events` | stream | `t` type (`device-status`, `alarms-snapshot`, `script-console`, `script-command`, `project-changed`), `j` JSON data | `MAXLEN ~ streamMaxLen.events` |
| `<p>:p:<projectId>:alarms` | string | JSON of the last `alarms-snapshot` | 1 |
| `<p>:cmd:<node>` | stream | `id` uuid, `f` from node, `dl` deadline ms, `t` type, `j` JSON payload | `MAXLEN ~ streamMaxLen.commands` |
| `<p>:reply:<node>` | stream | `id` command id, `ok` `1`/`0`, `j` JSON result or `{ code, message }` | `MAXLEN ~ streamMaxLen.commands` |
| `<p>:gw` | hash | field gatewayId → front node | refreshed every 10 s; field removed on disconnect |

Command types: `write` (`setTagValue`/`setDeviceValue`), `device-call` (`{ fn, args }` for the other
devices functions of design §4.4), `browse`, `attributes`, `run-script`, `alarm-ack`, `alarms-clear`,
`gateway-in`, `gateway-out`.

Value types in `v`: JSON numbers, strings, booleans, arrays as today on the socket; `Buffer`/typed
arrays are sent as arrays (same as `tagsToSend` output today).

## 4. Settings (`settings.default.js`, version 1.9)

```js
liveValues: { windowMs: 100 },
daqQueue: { maxSamples: 100000, flushMs: 500, batchSize: 5000 },
scale: {
    enabled: false,
    role: 'both',                       // FUXA_ROLE=front|worker|both (scaled mode only)
    node: '',                           // FUXA_NODE; default ha.node, then <hostname>:<port>
    redis: {
        url: 'redis://127.0.0.1:6379',  // or sentinels: [{ host, port }], name: 'mymaster'
        sentinels: null,
        name: 'mymaster',
        password: '',
        tls: false,
        prefix: 'fuxa'
    },
    heartbeatMs: 2000,
    commandTimeoutMs: 5000,
    shardLeaseSeconds: 15,
    rebalanceMinIntervalSec: 60,
    streamMaxLen: { values: 100000, events: 10000, commands: 10000 }
}
```

`scale.redis.password` is a secret: excluded from `settings_key`, from `GET /api/settings` answers
(masked like the other passwords) and from logs.

## 5. In-memory structures

| Where | Structure |
|---|---|
| Value dispatcher | per project `index: Map<tagId, Set<socket>>`; `pending: Map<socket, Map<tagId, entry>>`; per socket `subs: Set<tagId>`, `vb: boolean` |
| DAQ queue | per DAQ node `entries: Array<{ tags, deviceName, deviceId, ts }>`, `size` (samples), `dropped` |
| Alarms | `byTag: Map<tagId, alrkey[]>`, `dirty: Set<alrkey>`, `pending: Set<alrkey>` |
| Front | value cache per project `Map<tagId, { deviceId, value, timestamp, quality }>`; shard cache `Map<projectId, Map<shard, { owner, epoch }>>`; `deviceShard: Map<deviceId, shard>` |
| Worker | held shards `Map<projectId:shard, { epoch, devices[] }>`; `renewedAt` |
| Bus | pending command promises `Map<commandId, { resolve, reject, timer }>` |

Devices interface implemented by the bus devices facade (design §4.4): every export of
`runtime/devices/index.js` (`init`, `start`, `stop`, `load`, `loadDevice`, `update`, `updateDevice`,
`removeDevice`, `getDevicesStatus`, `getDevicesValues`, `getDeviceValue`, `getTagValue`, `setTagValue`,
`setDeviceValue`, `getDeviceIdFromTag`, `browseDevice`, `browseForDevices`, `readNodeAttribute`,
`getDeviceTagsResult`, `isWoking`, `getSupportedProperty`, `getRequestResult`, `getTagFormat`,
`enableDevice`, `getDevice`, `getTagId`, `getTagDaqSettings`, `setTagDaqSettings`, `getDeviceProperty`,
`setDeviceProperty`, `getHistoricalTags`, `tagPermission`); a unit test checks the key sets are equal.
