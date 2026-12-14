# ADR-001: A local plugin list in the gateway's settings, merged with the main server's

Status: Accepted 2026-12-14.

## Context
A gateway has no project store, so the shared plugin list of spec 018 never reaches it. Spec 019 sends
only the drivers of its devices, and only while the main server is reachable. Integrators build gateway
images and plant engineers set up gateways before the main server is reachable.

## Decision
* `settings.gateway.plugins`: an array of `"name@version"` or `{ name, version }`. The environment
  `FUXA_GATEWAY_PLUGINS` (`name@version,name@version`) replaces it, as the other `FUXA_GATEWAY_*` values do.
  Entries that fail the package name and exact version check are dropped with an error log.
* The agent installs the local list at start, before it applies the cached configuration.
* With the main server's list: one entry per name; the local entry wins; a different version is logged
  as a warning once per name, local version and server version.
* An installed plugin is never replaced by another version (spec 018 rule).

## Consequences
* A container image sets `FUXA_GATEWAY_PLUGINS` and gets its drivers at first start without the main server.
* Custom packages (for example used by scale scripts) are covered by the same list.
