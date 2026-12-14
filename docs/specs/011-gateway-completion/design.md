# Design 011 — Gateway completion

## 1. Protocol additions (`runtime/gateway/protocol.js`)

```js
BACKFILL: 'backfill',     // gateway -> server { t, items: [{ p, d, v: { <tagId>: [value, ts] } }] }
ATTRIBUTES: 'attributes', // server -> gateway { t, req, p, d, node }
```

`BACKFILL` items have the VALUES shape. `ATTRIBUTES` is a request answered by
the existing `RESULT` message, exactly like `WRITE`/`BROWSE`.

## 2. API‑key binding (TASK‑1101)

- Record field: `gateway` (optional gateway id string). Storage is JSON per
  key (`apikeys` table `value`) → no migration.
- `hub._authenticate(req)`: read header gateway id; after
  `findValidApiKey` succeeds, refuse (close 4401) when `record.gateway` is
  set and `record.gateway !== gatewayId`. Unbound keys: unchanged behavior.
- HTTP API (`verifyApiOrToken`) unchanged.
- Client: `ApiKey.gateway?: string`; dialog gains an optional "Gateway"
  input (validated with the same id pattern on save, client‑side hint); list
  shows the binding column.

## 3. Attributes (TASK‑1102)

- Hub: `readNodeAttribute(gatewayId, projectId, deviceId, node)` →
  `_request(ATTRIBUTES…)`; throws `result.error` when not ok (like browse).
- Agent: `_onAttributes` → `entry.dev.readNodeAttribute(message.node)`
  (the Device wrapper implements it for OPC UA, rejects otherwise).
- Proxy: `readAttribute(node)` forwards to the hub like `browse` (same
  connected checks).

## 4. Scale scripts (TASK‑1103)

- Hub `_defaultConfigSource`: per project, after collecting the gateway's
  devices, collect referenced script ids from their tags
  (`scaleReadFunction`, `scaleWriteFunction`), load the project SCRIPTS
  section once, keep only those ids, attach `scripts` (full script objects)
  to the project entry. Rev hash covers them automatically.
- Agent: one `MyScriptModule` runner (`create(eventsProxy, logger)`); on
  every applied config it reloads with the union of all projects' scripts
  (by id; first wins). The per‑device runtime stub becomes
  `scriptsMgr: { runScript: (script) => runner.runScript(script) }` —
  `device-utils.callScaleScript` then works unchanged inside gateway
  drivers. Runner script‑console events go nowhere (gateway has no UI);
  msm's console shim emits on the passed events object, so pass a private
  EventEmitter.
- The `scale scripts are not available` rejection stub and `_warnUnsupported`
  are removed.

## 5. Backfill (TASK‑1104)

Agent:

- `buffer = []` of VALUES items; `bufferSamples` counter.
- `_flush` while `!online`: instead of discarding `pending`, push the items
  (same `{p,d,v}` snapshots) to the buffer; enforce `gw.backfillMax`
  (samples = sum of tag entries): while over the cap, shift the oldest item
  (warn once until back under the cap).
- `_onConfig` (socket still current): set `online = true`, then
  `_sendBackfill()` (chunked ≤500 samples per message, chronological), clear
  the buffer, then the snapshot. *(Amended 2026‑12‑14:)* when the config
  carries `ack: true`, each chunk gets a `seq` and stays in the buffer until
  the hub answers `backfill-ack { seq }`; unconfirmed chunks are kept on
  disconnect and sent again, and a config received while chunks are in flight
  does not resend them. Devices removed by the new config drop their
  buffered items (filter buffer by current device keys on apply).

Hub: `BACKFILL` case → `_onValues(conn, message, 'backfill')` sharing the
ownership validation; emits `{ type: 'backfill', values: changed }`.
*(Amended 2026‑12‑14:)* backfill values are not stored in the entry's current
values; a message with `seq` is answered with `backfill-ack { seq }`; the
config message carries `ack: true`.

Proxy `_onEvent` `backfill`: samples sorted by ts are grouped per tag;
maintain per‑tag running `lastDaqSaved` seeded from `tag.daq.lastDaqSaved`;
for each sample build a throwaway tag view `{...tag, daq: {...tag.daq,
lastDaqSaved: running}, changed: prevDifferent}` and include it when
`deviceUtils.tagDaqToSave(view, ts)` passes (copy carries the updated
`lastDaqSaved` back into the running map). Accepted samples go to
`addDaq(changed, name, id)` exactly like live ones. Live vars untouched.

Settings: `gateway.backfillMax` (default 10000, env
`FUXA_GATEWAY_BACKFILL_MAX` optional) resolved in `gateway/settings.js`.

## 6. Docs (TASK‑1105)

HowTo‑Gateway "Limits (phase 1)" section replaced by "Backfill, scale scripts
and key binding" notes; Architecture "Limits of phase 1" updated; the four
gateway bullets removed from `docs/index.md` known limitations (the
multi‑server/newer‑features bullet stays). CHANGELOG Unreleased → Added.
