# Plan 022 — Scaling settings in the editor

PRD: [prd.md](prd.md). Status: Approved 2026-12-15 (with the PRD).

## Architecture

```text
Editor  Settings dialog › Scaling tab ──GET/POST /api/scale/settings──▶ api/scale (admin)
                                      ──POST /api/scale/test-redis────▶      │
                                                                             ▼
                                         runtime/scale/settings.js  (validate, sanitize, merge, diff)
                                                                             │
                                  mysettings.json  { scale, liveValues, daqQueue }  ◀── write
                                                                             │
                     main.js at start: settings.js ◀─ fromUser(mysettings) ──┘
```

- **One new server module, `runtime/scale/settings.js`**, with no dependencies, owns the three keys:
  validation (FR-3), the copy for the browser (FR-4), the password merge, reading them from
  `mysettings.json` at start (FR-2), and the comparison with the settings in use (FR-7). It is loaded
  with the scaled mode off too (by `main.js` and the API), like `runtime/scale/index.js`.
- **The API stays in `api/scale`** (already admin-only and allowed on every role) with two new routes for
  the settings and one for the Redis test; the test uses `runtime/scale/redis.js` `ping`, loaded only
  when called.
- **`/api/settings`** keeps the saved scaling keys on write (as it does for `storage`), and the sanitizer
  removes the Redis password; the public copy drops `scale`.
- **Client**: one new tab in `AppSettingsComponent`, with its own *Save* and *Test Redis*, a small service
  for the three routes, and a pure helper for the client-side checks and the form ↔ settings mapping
  (unit-tested without Angular).

## Decisions

- [ADR-001](adr/ADR-001-settings-per-server.md) The settings are kept per server, in `mysettings.json`.
- [ADR-002](adr/ADR-002-apply-at-next-start.md) Everything except the live-value window applies at the
  next start; the editor shows *restart needed*.
- [ADR-003](adr/ADR-003-own-routes-and-secrets.md) Own routes under `/api/scale`, the password never leaves
  the server, the dialog's OK never touches the keys.

## Risks

- **Different settings on the servers of one cluster** (Redis, prefix, intervals). Mitigation: the tab
  says which settings must match on every server; the docs give the procedure. The cluster status
  (`/api/scale/status`) still shows the servers that joined.
- **A wrong saved setting stops processing after a restart** (unreachable Redis). Mitigation: *Test Redis*
  before saving; the server keeps serving the editor while it waits for Redis (spec 021), so the setting
  can be fixed from the editor and the server restarted.
