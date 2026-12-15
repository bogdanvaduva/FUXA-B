# ADR-002 — Apply at the next start, except the live-value window

Status: Accepted 2026-12-15.

## Context

The scaled mode decides at start which managers a server runs, which Redis connections it opens and which
shards it may claim. Switching it while running would need every manager, the bus and the control plane
to be torn down and rebuilt in order. The history queues read their limits when they are created. The
live-value window is read on every value (`runtime/live/value-dispatcher.js`, a function).

## Decision

Saving changes the file and, for `liveValues.windowMs`, the running setting. Everything else applies at
the next start of the server process. The API answers which saved settings differ from those in use and
the editor shows *restart needed* while any does.

## Consequences

- No new restart path to test or to get wrong under load; the restart is the one already used (service,
  container, `npm start`).
- An administrator must restart the server; the tab says so and lists the settings concerned.
