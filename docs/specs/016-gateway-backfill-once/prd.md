# PRD 016 — A gateway backfill sample sent again is stored once

## Problem

The gateway keeps a backfill chunk until the main server confirms it (spec 012). When the link
drops after the main server received a chunk but before the confirmation reached the gateway, the
gateway sends the chunk again on the next connection, and DAQ stores its samples twice
(documented known limitation).

## Requirements

- **FR‑1** The main server drops a backfill sample it already received from the same gateway: same
  device (project and device id), tag and timestamp.
- **FR‑2** The memory survives the reconnections of the gateway and is bounded (the last 50000
  samples per gateway); it is not persisted.
- **FR‑3** Current values (`values` messages) are never filtered, and the gateway protocol doesn't change:
  older gateways benefit too.
- **FR‑4** Docs: HowTo‑Gateway, known limitations, CHANGELOG.

## Acceptance criteria

- **AC‑1** Given a backfill chunk received, **when** the gateway reconnects and sends the same samples
  again with a new one, **then** DAQ gets each sample once, and the new one.
- **AC‑2** The existing gateway tests pass unchanged.
- **AC‑3** Full server suite green.
