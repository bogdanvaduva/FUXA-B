# Plan 006: Security settings stored with the users

Approved PRD: [prd.md](prd.md). Blanket approval of the phases, 2026-12-13.

## Architecture

```
POST /api/settings ──► runtime.settings ──► users.saveSecurity() ──► PostgreSQL schema: security_settings
                                                                          │ pg_notify { security: true }
                                                                          ▼
other servers: prjstorage listener ──► runtime.onProjectStorageChange({ security }) ──► users.syncSecurity()
                                                                          ──► api.reloadAuth() (+ sign out)
start / restart after a users store change ──► users.syncSecurity() (store wins; empty store is seeded)
```

* The users module owns the security values of its store (`runtime/users/security-store.js`). The runtime asks it
  through `users.syncSecurity()` and `users.saveSecurity()`, so `runtime/index.js` gets no new `require`.
* PostgreSQL users store: the table `security_settings` (one row, JSON) of the storage schema. SQLite users store:
  the settings stay in `mysettings.json` as today ([ADR-001](adr/ADR-001-sqlite-keeps-local-settings.md)).
* The change notification reuses the project storage channel with a `security` flag
  ([ADR-002](adr/ADR-002-notify-on-project-channel.md)).
* The startup waits for the security sync before `init-users-ok`, so the server never listens with the local values
  while the store has others.
* `api.reloadAuth()` re-initializes the JWT helper and the auth API from `runtime.settings` (secret, durations).
* Client: the "no access" message of a guest offers **Sign in**. The views open the login dialog. After the sign-in
  the socket already reconnects with the new token and is attached again.
