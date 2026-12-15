# Data model 022 — Scaling settings in the editor

## 1. `mysettings.json` (per server)

Three keys are added next to the editor's other settings; the server reads them at start over
`settings.js` (design §4). Shapes are those of `settings.default.js` (spec 021):

```json
{
    "scale": {
        "enabled": true,
        "role": "front",
        "node": "front-1",
        "redis": { "url": "redis://10.0.0.5:6379", "sentinels": null, "name": "mymaster",
                   "password": "…", "tls": false, "prefix": "fuxa" },
        "heartbeatMs": 2000,
        "commandTimeoutMs": 5000,
        "shardLeaseSeconds": 15,
        "rebalanceMinIntervalSec": 60,
        "streamMaxLen": { "values": 100000, "events": 10000, "commands": 10000 }
    },
    "liveValues": { "windowMs": 100 },
    "daqQueue": { "maxSamples": 100000, "flushMs": 500, "batchSize": 5000 }
}
```

`redis.sentinelPassword` and a TLS options object (`tls: { ca, … }`) are kept when present. Other keys
of `scale` written by hand are kept.

## 2. Validation rules (server `validate`, client `checkForm`)

| Field | Rule |
|---|---|
| `scale.enabled`, `scale.redis.tls` | boolean |
| `scale.role` | `front`, `worker` or `both` |
| `scale.node` | string, at most 128 characters, no control characters; empty = default |
| `scale.redis.url` | `redis://` or `rediss://` followed by a host, no password in it (use the password field); required unless Sentinels are given |
| `scale.redis.sentinels` | `null`/empty, or 1–16 entries `{ host: non-empty string, port: 1–65535 }` |
| `scale.redis.name` | non-empty, at most 128 characters, when Sentinels are given |
| `scale.redis.password`, `sentinelPassword` | string, at most 512 characters |
| `scale.redis.prefix` | 1–64 characters among `A–Z a–z 0–9 _ . : -` |
| `scale.heartbeatMs` | integer 250–60 000 |
| `scale.commandTimeoutMs` | integer 100–120 000 |
| `scale.shardLeaseSeconds` | integer 3–600, and `× 1000 ≥ 2000 + 2 × heartbeatMs` (fencing margin) |
| `scale.rebalanceMinIntervalSec` | integer 0–86 400 |
| `scale.streamMaxLen.values` / `events` / `commands` | integer 1 000–10 000 000 |
| `liveValues.windowMs` | integer 0–5 000 |
| `daqQueue.maxSamples` | integer 1 000–10 000 000 |
| `daqQueue.flushMs` | integer 50–60 000 |
| `daqQueue.batchSize` | integer 1–100 000 |

Numbers given as numeric strings are accepted and stored as numbers. The lease rule uses the heartbeat
of the request, else the saved one.

## 3. Browser copy of `scale.redis`

`{ url (without password), sentinels, name, tls (boolean), prefix, passwordSet, sentinelPasswordSet,
tlsOptions }`. The same copy is in `GET /api/settings` for administrators; non-administrators get no
`scale`.
