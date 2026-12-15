# ADR-003 — Own routes, the password stays on the server

Status: Accepted 2026-12-15.

## Context

`POST /api/settings` writes the whole body the editor sends into `mysettings.json` and restarts the
runtime. The editor's copy of the settings comes from `GET /api/settings`, which today includes the
Redis password. Removing the password from that copy would make the dialog's OK save the settings
without it.

## Decision

- The scaling settings are read and written only through `GET` / `POST /api/scale/settings`, and Redis is
  tested through `POST /api/scale/test-redis`, all administrator-only.
- The password is sent to the browser only as `passwordSet`; an empty field keeps the saved password,
  `clearPassword: true` removes it.
- `POST /api/settings` replaces any `scale`, `liveValues` and `daqQueue` in its body with the saved ones
  (as it does for `storage`). `GET /api/settings` removes the Redis password, and its public copy drops
  `scale`.

## Consequences

- Saving the scaling settings doesn't restart the runtime (nothing would change before the next start
  anyway, ADR-002), and the dialog's OK can't undo them.
- One more admin route group to keep in the worker allow-list (already covered by `/api/scale/`).
