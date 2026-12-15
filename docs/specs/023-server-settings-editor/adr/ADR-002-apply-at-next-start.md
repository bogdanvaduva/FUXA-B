# ADR-002 — The new server settings apply at the next start

Status: Accepted 2026-12-15.

## Context

The settings are read once: the CORS check and the request log in `main.js`, the rate limiters and the
OIDC routes in `api/index.js`, the heartbeat timer and the project runtimes at runtime start, high
availability in its lease loop, the watchdog when a device is created, plugins at start, Node-RED's
context at its start. Applying each one live needs its own re-initialization and tests.

## Decision

Save now, apply at the next start, as the scaling settings (spec 022 ADR-002). The answer lists the
settings whose saved value differs from the one in use (`changes`), and the tab shows a restart notice.

## Consequences

- One rule for all the new settings; the running server stays consistent with what it started with.
- OK stops writing the rate limits and the unsafe Node-RED modules into the running settings (they had no
  effect there), so "in use" stays true.
- Restarting is the administrator's job (service manager, Docker, Electron).
