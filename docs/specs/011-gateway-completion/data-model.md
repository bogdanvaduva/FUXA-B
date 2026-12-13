# Data model 011 — Gateway completion

## API key record (stored JSON in `apikeys.value`)

Existing fields plus one optional field:

| Field | Type | Meaning |
|---|---|---|
| `gateway` | string, optional | Gateway id this key is bound to; gateway connections presenting a different id are refused. Empty/unset = any gateway (and normal HTTP API use). |

No storage migration: values are JSON text per key, unknown fields round‑trip
through the settings API.

## Gateway config message (protocol addition)

```jsonc
{ "t": "config", "rev": "<sha1>", "projects": [
  { "id": 1, "name": "default",
    "devices": [{ "device": {…}, "security": null }],
    "scripts": [{ "id": "…", "name": "scaleIt", "code": "…", "parameters": […] }]
  }
]
```

`scripts` contains only the scripts referenced by the assigned devices'
tags (`scaleReadFunction`/`scaleWriteFunction`). Older gateways ignore the
field; older servers simply don't send it (empty array).

## New protocol messages

| Message | Direction | Shape |
|---|---|---|
| `backfill` | gateway → server | `{ t, items: [{ p, d, v: { tagId: [value, ts] } }] }` (like `values`, max ~500 samples per message) |
| `attributes` | server → gateway | `{ t, req, p, d, node }`, answered by `result` |

## Gateway settings addition

| Setting | Default | Meaning |
|---|---|---|
| `gateway.backfillMax` | 10000 | Max buffered samples kept while disconnected; oldest dropped beyond it |
