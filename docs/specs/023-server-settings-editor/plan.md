# Plan 023 — Server settings in the editor, responsive Settings dialog

PRD: [prd.md](prd.md). Approved 2026-12-15 with the PRD.

## Architecture

```
Editor (Settings dialog)                    Server
 ├ System tab ── OK ───────────────────────▶ POST /api/settings ── guard: OIDC still valid (ADR-003)
 ├ Server / Availability / Single sign-on ─▶ GET/POST /api/server-settings (admin)
 │   own Save per tab                          └ runtime/server-settings.js: validate, secrets, next, changes
 │                                              └ mysettings.json  { …, serverSettings: { key: value } }
 └ responsive layout (CSS only, ADR-004)     main.js at start: fromUser(settings, mysettings.serverSettings)
```

## Components

1. **`server/runtime/server-settings.js`** (no dependencies; the OIDC check is required lazily): the keys
   and their groups, defaults, ranges, `fromUser`, `validate`, `mergeSecrets`, `sanitize`, `pick`,
   `next`, `changes`, `oidcErrors`.
2. **`server/api/server-settings`**: `GET` / `POST /api/server-settings`, admin only.
3. **`server/main.js`**: reads `mysettings.serverSettings` at start (ADR-001).
4. **`server/api/index.js`**: mounts the routes; `POST /api/settings` drops the new keys and the section
   from the body and puts back the saved section, refuses an OIDC-breaking security change; the rate
   limits and unsafe Node-RED modules are no longer applied in memory.
5. **Client**: `_helpers/server-settings.ts` (form mapping, checks, ranges equal to the server's),
   `_services/server-settings.service.ts`, three tabs and the refresh-cookie fields in
   `AppSettingsComponent`, `en.json` keys.
6. **Responsive layout**: the dialog and all its tabs use wrapping rows and fluid field widths (ADR-004).

## Decisions

- [ADR-001](adr/ADR-001-own-section.md) — the settings live in their own section `serverSettings`.
- [ADR-002](adr/ADR-002-apply-at-next-start.md) — they apply at the next start.
- [ADR-003](adr/ADR-003-oidc-start-safety.md) — single sign-on is validated on save and protected on OK.
- [ADR-004](adr/ADR-004-responsive-dialog.md) — the dialog becomes responsive with CSS only.

## Risks

- A saved configuration that fails at start (OIDC): mitigated by ADR-003; an administrator can still
  remove the section from `mysettings.json`, documented.
- Wrong allowed origins block cross-origin clients (another web app, the Angular dev server): the editor
  served by FUXA itself is same-origin and not affected. An empty list allows no other origin. Documented.
- Rate limits too low lock users out: minimum values (data model) and documented.

## Testing

Mocha: module tests and API tests (temporary `mysettings.json`, the real `api/index.js` for the
`/api/settings` guard). Client `node --test`: mapping, checks, ranges equal to the server's. Chromium
(Playwright): each tab at 360, 768 and 1280 px without horizontal overflow, save flows, restart with the
saved settings.
