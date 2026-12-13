# Plan 011 — Gateway completion

Server + protocol + one editor field. No storage schema change (API keys are
JSON records; scripts already stored per project).

| Task | Change |
|---|---|
| TASK‑1101 | **Key binding.** `ApiKey.gateway?: string` (client model + dialog field + list column + i18n). Hub `_authenticate(req, gatewayId)`: after `findValidApiKey`, refuse when `record.gateway` is set and ≠ the connection's gateway id. |
| TASK‑1102 | **OPC UA attributes.** Protocol `ATTRIBUTES` message; hub `readNodeAttribute(gatewayId, p, d, node)` via `_request`; agent `_onAttributes` → `entry.dev.readNodeAttribute(node)`; `GatewayProxy.readAttribute(node)` forwards instead of rejecting. |
| TASK‑1103 | **Scale scripts.** Hub config source attaches the scripts referenced by the gateway's devices (`projects[].scripts`, full objects). Agent loads them into a `MyScriptModule` runner and its per-device runtime `scriptsMgr.runScript` delegates to it (replacing the rejection stub); `_warnUnsupported` removed. |
| TASK‑1104 | **Backfill.** Agent: while offline, `_flush` appends the would‑be VALUES items to a bounded buffer (`gw.backfillMax` samples, drop‑oldest + warn); on config receipt (online) it sends `BACKFILL` batches (≤500 samples) before the snapshot. Hub: validates ownership, emits `{type:'backfill'}` to the device's listeners. `GatewayProxy`: backfill samples go to DAQ only (per‑tag DAQ settings honored with a running `lastDaqSaved` over the batch), never into the live vars. |
| TASK‑1105 | **Docs + gates.** HowTo‑Gateway (limits section rewritten: backfill bound, key binding, `$`‑function caveat), Architecture roadmap limits, `docs/index.md` known limitations, CHANGELOG. Full suites + ESLint + production build. |
| TASK‑1106 | Phase 6 verify report. |

## ADRs

- ADR‑001: scale scripts execute on the gateway with scripts shipped in the config.
- ADR‑002: backfill is a bounded in‑memory buffer on the gateway, DAQ‑only on the main server.

## Tests

New `server/test/gateway/gatewayPhases.test.js` (real hub + agent + fake
drivers, the `gateway.test.js` harness pattern): key binding accept/refuse,
attributes round‑trip, scale read/write through a scripted fake driver,
backfill ordering + DAQ‑only delivery + overflow drop. Existing gateway
suites must stay green.
