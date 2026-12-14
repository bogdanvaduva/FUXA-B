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
  *(Amended 2026‑12‑14:)* backfill samples never replace the hub's current
  values, and delivery is at least once (see Amendments).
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
  keep working for any gateway (legacy compatibility). *(Amended 2026‑12‑14:)*
  a bound key is refused on the REST API (HTTP 403): it is the gateway's
  connection credential, so a key stored on an edge device gives no admin
  access to the main server. Unbound keys are unchanged. The editor API‑key
  dialog offers the optional field.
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

## Amendments

**2026‑12‑14 (review fixes)**

- **FR‑3:** a key bound to a gateway is refused on the REST API (HTTP 403).
  Previously the binding constrained gateway connections only, so a key
  stored on an edge device still granted admin on the main server's REST API.
  The Node-RED editor refuses it the same way.
  Tests: `test/authorization/apiKeyGatewayBinding.test.js`,
  `test/authorization/nodeRedSecurity.test.js`.
- **FR‑1, delivery:** the main server confirms each backfill chunk
  (`backfill-ack { seq }`, advertised by `ack: true` in the config); the
  gateway removes a chunk from its buffer (and the backfill file, spec 012)
  only once confirmed. Chunks unconfirmed when the link drops are sent again:
  at least once, so DAQ may receive a sample twice. A gateway connected to a
  main server without `ack` keeps the previous behavior (deleted once sent).
- **FR‑1, live values:** backfill samples go to DAQ only; they no longer
  overwrite the values cached by the hub for proxies that connect later.
- Tests: `test/gateway/gatewayPhases.test.js` (backfill confirmation, older
  server, hub ack, backfill does not replace the current value).
