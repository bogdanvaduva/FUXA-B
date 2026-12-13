# ADR‑002 — Backfill: bounded in‑memory buffer on the gateway, DAQ‑only on the server

Status: accepted (2026‑12‑13).

## Decision

- While disconnected, the gateway buffers the exact VALUES items it would
  have sent (one item per device per flush batch, samples already
  change‑deduped by the agent). The buffer is **in memory only**, bounded by
  `gateway.backfillMax` samples (default 10000); overflow drops the oldest
  samples and logs one warning per overflow episode. A gateway restart loses
  the buffer (the existing config cache already covers restart‑without‑server
  for the *configuration*; persisting samples was rejected for phase scope:
  it would need atomic append/replay across crashes).
- On reconnection the agent sends the buffer as `BACKFILL` batches **before**
  the snapshot, so live values converge to current afterwards regardless.
- The hub validates ownership exactly like VALUES and emits a distinct
  `backfill` event. The GatewayProxy writes those samples to DAQ only —
  honoring each tag's DAQ settings (`daq.enabled/restored`, changed‑only or
  interval, evaluated over the batch in timestamp order with a running
  `lastDaqSaved` seeded from the tag's current value) — and never touches the
  live variables, so a backfill arriving after newer live values cannot
  regress what the views show.

## Consequences

- DAQ may receive a sample twice at the seam (last buffered sample ≈ snapshot
  sample for unchanged tags): same timestamp and value, visually harmless.
- Long outages are bounded by `backfillMax`: at a 250 ms flush with a few
  tags changing, the default covers hours; integrators raise it for slow
  plants. Overflow is logged, never silent.
