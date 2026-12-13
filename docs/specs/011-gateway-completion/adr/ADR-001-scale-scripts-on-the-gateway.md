# ADR‑001 — Scale scripts execute on the gateway, definitions shipped in the config

Status: accepted (2026‑12‑13, user asked to finish all gateway phases).

## Decision

Scale scripts run **on the gateway**, executed by the same script module
(`runtime/scripts/msm.js`) the main server uses, fed with the script
definitions the main server sends in the gateway config
(`projects[].scripts`: only the scripts referenced by the gateway's devices'
tags `scaleReadFunction`/`scaleWriteFunction`).

## Why not on the main server (proxy)?

`device-utils.tagValueCompose`/`tagRawCalculator` compose linear scaling,
expressions, deadband and the scale script in a fixed order inside the
driver. Splitting that composition across the proxy (script) and the gateway
(driver) would change the order for tags using both — and the proxy would
have to reimplement the script call per tag. Running the existing code path
unchanged on the gateway preserves semantics exactly; the gateway process is
the same codebase, so the script module is reused as‑is.

## Consequences

- Script code travels over the gateway connection (wss when TLS is used) and
  is cached in the gateway config file (already mode 0600, it holds device
  credentials too).
- Scale scripts using system functions (`$getTag`, `$setTag`, globals set by
  the main server's script manager) do not work on the gateway — they fail
  into the same pass‑through‑with‑log behavior as any script error. Pure
  parameter scripts (the normal scaling use) work.
- Legacy gateways that receive a config without `scripts` simply have no
  scale runner; their drivers keep today's behavior until upgraded.
- Addendum (2026‑12‑13 review): the gateway keeps one script runner **per
  project**, because the script module keys scripts by name and two projects
  may define a same‑named scale script with different code; each device's
  runtime delegates to its own project's runner.
