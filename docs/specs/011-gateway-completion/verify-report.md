# Verify report 011 — Gateway completion

Gate date: 2026‑12‑13. Changes: hub key binding + attributes forwarding + backfill events +
config scripts; agent scale‑script runner + bounded backfill buffer; GatewayProxy
`readAttribute` + DAQ‑only backfill; protocol `BACKFILL`/`ATTRIBUTES`; gateway settings
`backfillMax`; editor API‑key `gateway` field; docs; production `client/dist` rebuild.
No running‑project data was changed (no live gateway in this environment).

## Acceptance criteria

| AC | Verdict | Evidence |
|---|---|---|
| AC‑1 Backfill to DAQ, live value latest | **Pass** | `test/gateway/gatewayPhases.test.js` AC‑1: gateway disconnected (hub refuses/closes), emits 2 and 3 while offline; on reconnect DAQ (proxy `addDaq` capture) receives samples 2 and 3 with timestamps, and the proxy's live value is 3. Real hub + agent + proxy over WebSocket. |
| AC‑2 Overflow drops oldest + warns | **Pass** | AC‑2 test (`backfillMax: 2`, four offline samples): agent log contains "backfill buffer full"; DAQ receives only 12 and 13; live value 13. |
| AC‑3 Scale scripts on gateway | **Pass** | AC‑3 test: fake driver composes values through `device-utils` with the agent's runtime; read 4 → proxy sees 40 (`scaleRead`), write 50 → driver records raw 5 (`scaleWrite`). Scripts arrive via the hub config (`projects[].scripts`) and run through the reused `MyScriptModule`. |
| AC‑4 Key binding | **Pass** | AC‑4 test: key bound to `gw-bound` refused (hub logs the binding, agent never online) as `gw1`, accepted as `gw-bound`; unbound key accepted as `gw-any`. Editor field is code‑level (dialog input + list column, production build compiles; interactive editor check not performed — sign‑in gated instance, same deviation class as 009/010). |
| AC‑5 Attributes through gateway | **Pass** | AC‑5 test: `proxy.readAttribute('ns=1;s=A')` returns the fake driver's attribute through hub → agent → result. |
| AC‑6 Suites at baseline | **Pass** | Server `npm test` (Node 22): **1678 passing, 83 pending, 0 failing** (1673 baseline + 5 new; existing gateway suites 14/14 green within it). Client `node --test test/*.test.cjs`: 168 pass / 16 fail = known baseline (12 Playwright widget + 4 widget‑shared‑tag‑bindings). ESLint clean on touched client files. Production build regenerated `client/dist` (`main.ed779d0df03ae388.js`). |

## Deviations and notes

1. **Editor API‑key dialog not exercised interactively** (AC‑4 half): binding storage, hub
   enforcement and the dialog code are covered by tests/build; the dialog itself needs a
   signed‑in editor session. One‑minute manual check: Setup → API Keys → add Bound gateway.
2. **No live gateway hardware/plant test**: verification is hub+agent+proxy over real
   WebSockets with fake drivers (the established gateway test pattern). A field check with a
   real PLC behind NAT is recommended before relying on backfill volumes.
3. **Backfill seam duplicate**: the last buffered sample and the snapshot sample for an
   unchanged tag can both reach DAQ with the same timestamp/value (documented in ADR‑002) —
   visually harmless, accepted.
4. **Scale scripts using system functions** (`$getTag` etc.) fail into the main‑server
   pass‑through behavior on the gateway (documented in HowTo‑Gateway); pure parameter scripts
   work (AC‑3).
5. **Restart needed** for a running server/gateway to pick up the new code (protocol additions
   are backward compatible: old gateways ignore `scripts` and never send `BACKFILL`;
   old servers ignore unknown message types with a warning).

## Gate

**Green with the recorded deviations.** User instruction "finish gateway all the phases"
(2026‑12‑13) approved spec and implementation; committing as specs / feat+docs / Build,
local only, not pushed.
