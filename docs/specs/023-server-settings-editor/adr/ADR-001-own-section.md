# ADR-001 — The server settings set from the editor live in their own section

Status: Accepted 2026-12-15.

## Context

The dialog's OK sends back the whole settings object it received from `GET /api/settings` (the server's
settings, sanitized), and the server writes it as `mysettings.json`. So existing files already hold
top-level copies of `allowedOrigins`, `ha`, `oidc` (without `clientSecret`), the rate limits, … taken
from `settings.js` at the time of some earlier OK. `main.js` reads only a fixed list of top-level keys,
so those copies are harmless today.

## Decision

Save the new settings in `mysettings.json` under `serverSettings: { <key>: <value> }`, written only by
`POST /api/server-settings`, and read only that section at start (`runtime/server-settings.js`
`fromUser`). OK removes the new keys and the section from its body and puts back the saved section.

## Consequences

- Stale top-level copies are never read; the files of existing installations keep working unchanged.
- A key appears in the section only once an administrator saved its tab; until then `settings.js` decides.
- Objects (`plugins`, `ha`, `oidc`) are stored whole, as they will be used.
