# Intent 011 — Finish the gateway: remove the phase‑1 limits

## Why

The gateway (phases 1–5 of the architecture roadmap) works, but four phase‑1
limits remain documented in `docs/HowTo-Gateway.md` and `docs/Architecture.md`:

1. Values read while the gateway is offline are lost — DAQ has a gap until the
   reconnection snapshot.
2. Tag scale scripts (`scaleReadFunction`/`scaleWriteFunction`) don't run on a
   gateway: raw values are used.
3. API keys aren't tied to gateway ids: any valid key works for any gateway.
4. Reading an OPC UA node's attributes doesn't work through a gateway.

## Who

Plant operators running gateways behind NAT/firewalls, whose DAQ history,
scaled values and key hygiene depend on the gateway behaving exactly like a
locally read device.

## Outcome

A gateway is transparent: offline values are backfilled into DAQ on reconnect,
scale scripts run on the gateway with the same semantics as on the main
server, an API key can be bound to one gateway id, and OPC UA node attributes
are forwarded. The "Limits (phase 1)" sections are deleted from the docs and
from the known-limitations list.

## Non-goals

- Persistent (across gateway restart) backfill buffer — the buffer is
  in-memory and bounded; a gateway restart still loses buffered samples
  (documented).
- Scale scripts using system functions (`$getTag`, …): on the gateway only
  pure parameter-based scripts run; scripts from the project are sent to the
  gateway, system functions are not provided.
- Reading devices of non-running projects stays as phase 3 designed it (the
  gateway reads them, only running projects' proxies use the values) — needed
  so editor browse works for every project.
