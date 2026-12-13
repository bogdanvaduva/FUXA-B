# PRD 011 — Gateway completion (backfill, scale scripts, key binding, OPC UA attributes)

## Problem

`docs/HowTo-Gateway.md` "Limits (phase 1)" and the Architecture roadmap list
four behaviors where a gateway‑read device differs from a locally read one.
Each forces workarounds in production plants (DAQ gaps, unscaled values,
shared admin keys, missing node attributes in the editor).

## Requirements

- **FR‑1 Backfill.** While the gateway is disconnected from the main server it
  keeps reading its devices and buffers the value changes it would have sent
  (same values, same timestamps). On reconnection — after the config, before
  the snapshot — it sends the buffered samples; the main server writes them
  to DAQ (honoring each tag's DAQ settings) without touching the live values
  shown to clients. The buffer is bounded (`gateway.backfillMax`, default
  10000 samples); overflow drops the oldest samples and logs a warning.
- **FR‑2 Scale scripts on the gateway.** The main server sends the gateway the
  scripts referenced by its devices' tags (`scaleReadFunction`/
  `scaleWriteFunction`) as part of the config. The gateway executes them
  locally through the same script module the main server uses, so linear
  scaling, expressions and scale scripts compose exactly as for a local
  device. Scale scripts that use system functions (`$…`) are not supported on
  the gateway (documented); a failing script behaves as on the main server
  (value passes through, error logged).
- **FR‑3 API key ↔ gateway binding.** An API key record gains an optional
  `gateway` field (a gateway id). When set, the gateway hub accepts that key
  **only** for connections presenting that gateway id; keys without a binding
  keep working for any gateway (legacy compatibility). The binding constrains
  gateway connections only — HTTP API use of the key is unchanged. The editor
  API‑key dialog offers the optional field.
- **FR‑4 OPC UA attributes through the gateway.** The hub forwards a
  read‑node‑attribute request to the owning gateway (like browse today) and
  the `GatewayProxy` driver implements `readAttribute` through it instead of
  rejecting it.
- **FR‑5 Docs.** Remove the four limits from `HowTo-Gateway.md`,
  `Architecture.md` and the known‑limitations list in `docs/index.md`;
  document backfill bounds, key binding and the system‑function caveat.

## Acceptance criteria

- **AC‑1** Given a gateway disconnected while a tag changes, **when** it
  reconnects, **then** the main server's DAQ receives the buffered samples
  with their original timestamps, and the live value shown in the views is
  the latest one (unchanged by the backfill).
- **AC‑2** Given buffer overflow, **then** the oldest samples are dropped, a
  warning is logged, and the gateway keeps working.
- **AC‑3** Given a tag with `scaleReadFunction`/`scaleWriteFunction` on a
  gateway device, **then** read values arrive scaled and writes arrive
  converted, exactly as for the same device read locally.
- **AC‑4** Given an API key bound to gateway `plant-1`, **when** a gateway
  presents it as `plant-2`, **then** the hub refuses the connection (4401);
  as `plant-1` it connects; an unbound key still works for any gateway.
- **AC‑5** Given an OPC UA device on a gateway, **when** the editor/main
  server reads a node attribute, **then** the attribute is returned through
  the gateway.
- **AC‑6** Client and server suites stay at baseline (client: only the known
  pre-existing failures; new gateway tests pass); production `client/dist`
  rebuilt (editor change).
