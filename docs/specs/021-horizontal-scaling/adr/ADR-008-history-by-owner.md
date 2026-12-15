# ADR-008: History written by the owner, never through the bus

Status: Accepted 2026-12-15

## Context
History could be written by a dedicated consumer of the value stream, or by the worker that reads the device. The PRD requires no lost history during a Redis outage (within a buffer) and no duplicates on takeover.

## Decision
The worker that owns a shard decides and writes the history of its tags directly to the DAQ backend, through the batched DAQ write queue of stage 1. The value stream is for live data only.

## Consequences
* A Redis outage never touches history: no outage buffer is needed for history (the PRD's buffer bound is not used for it).
* On takeover, the new owner starts its own DAQ decisions; gateway backfill keeps its dedupe against DAQ (spec 019).
* Each worker needs access to the DAQ backend.
