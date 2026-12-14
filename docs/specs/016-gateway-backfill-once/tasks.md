# Tasks 016

## TASK-001 Drop repeated backfill samples in the hub
`server/runtime/gateway/hub.js`: `_backfillSeenBefore(gatewayId, deviceKey, tagId, ts)`, a Set per gateway
in arrival order, at most `BACKFILL_SEEN_MAX` (50000) keys, cleared by `close()`; `_onValues` skips the repeated
samples of `backfill` messages and emits nothing for an item left empty.

1. **Given** a chunk received, then the gateway reconnects. **When** it sends the same samples and a new one. **Then** DAQ gets 1, 2, 3 once each. (AC‑1)

## TASK-002 Docs
HowTo-Gateway, `docs/index.md`, CHANGELOG.
