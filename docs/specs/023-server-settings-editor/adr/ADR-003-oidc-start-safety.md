# ADR-003 — Single sign-on saved from the editor can't stop the server from starting

Status: Accepted 2026-12-15.

## Context

`main.js` refuses to start when `oidc.enabled` is on and the configuration is invalid
(`api/auth/oidc/config.validate`, fail closed). The check also depends on `secureEnabled`,
`enableRefreshCookieAuth` and `userRole`, which OK can change.

## Decision

- `POST /api/server-settings` runs the same `validate` on the configuration of the next start
  (the saved OIDC over the one in use, with the security settings in use) and refuses it with the errors
  mapped to the fields.
- `POST /api/settings` (OK) runs it with the requested security settings and the OIDC of the next start;
  if it fails, it answers 400 `oidc_conflict` and saves nothing.
- The client secret is handled like the other secrets: not sent, an empty field keeps it, *clear* removes
  it.

## Consequences

- Turning single sign-on off is always accepted; turning it on needs a complete configuration.
- A configuration in `settings.js` that is already invalid stays the administrator's to fix; OK is then
  refused with the same errors, which says what to fix.
