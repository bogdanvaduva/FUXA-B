# ADR-001 — Scaling settings are kept per server

Status: Accepted 2026-12-15.

## Context

The role and the node name differ on every server of a cluster; Redis, the key prefix and the intervals
must be the same on all of them. The settings could live in each server's `mysettings.json` or in the
shared PostgreSQL project store.

## Decision

Keep them in each server's `mysettings.json`, written by the editor of that server, read at its start over
`settings.js`.

## Consequences

- A server needs its settings before it can reach the store or Redis (the scaled mode is checked at start),
  so local settings are the only ones that can tell it where Redis is. A store-wide copy could not hold the
  role or name anyway.
- The settings that must match are set on each front server, or in `settings.js` on workers (a worker
  serves no editor: its API answers 503 except health and status). The tab and the docs list them.
- No new table and no change for the servers that don't use the editor.
