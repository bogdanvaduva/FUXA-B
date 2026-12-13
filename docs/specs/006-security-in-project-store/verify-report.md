# Verify report 006: Security settings stored with the users

Date: 2026-12-13. Gate: **green**, with one test that needs PostgreSQL (see the end).

| AC | Evidence | Result |
|---|---|---|
| AC-1 | `server/test/authorization/securityInStore.test.js` "applies the settings of the store over the local ones" (security on, editor-only, secret and duration from the store; local rate limit kept), "the security settings are synced at start before the users are ready" (sync before `init-users-ok`, so the server doesn't listen with the local values) | pass |
| AC-2 | "stores the server settings in a store that has none" (only the security keys, a secret generated) | pass |
| AC-3 | "a security change of another server applies without a restart" (notification → auth initialized again, project not reloaded, the socket stays); "notifies the other servers with a security change, not a project change" (payload `security: true`, `tables: []`) | pass |
| AC-4 | "a new secret is stored with the users, signs out the users and refuses the old sessions" (save → sign out → restart; the old token is refused and becomes a guest); "a new secret from another server signs out the signed in users" | pass |
| AC-5 | "a session signed by another server with the same secret is valid here" | pass |
| AC-6 | "the secret is never sent" (`GET /api/settings` as admin has no `secretCode`); the existing `settingsDisclosure.test.js` passes | pass |
| AC-7 | the security keys don't include the rate limits or OIDC (same test); the API test keeps `apiRateLimitMax` local | pass |
| AC-8 | "keeps the local settings with the SQLite users store" (fake storage and the real SQLite users store: `local`, nothing saved, nothing changed) | pass |
| AC-9 | `client/test/project-access.test.cjs` "with security on, the no-access message of a guest offers to sign in and asks for it on tap", "a signed in user refused the project gets no sign in offer"; the views open the login dialog on the request (`HomeComponent.openLoginDialog`), and the socket reconnects on the new token (existing behaviour, test "a project-access of the same project after a reconnect") | pass |
| AC-10 | Server: 1584 passing, 69 pending, 0 failing. Client: 151 pass, 16 fail (the 16 known failures that predate phase 2). eslint clean on the changed client files. Production build exit 0 | pass |

Needs PostgreSQL: "Security settings in the PostgreSQL users store", the table and the round trip with `usrstorage`, is skipped without
`FUXA_TEST_PG`. Docker isn't available on this machine, and the user's database wasn't used for tests.
The other tests use a fake users store.

## PostgreSQL run 2026-12-13

The gated test "seeds the store, then applies its values" passed on a local PostgreSQL 18 (`FUXA_TEST_PG`), in the full suite: 1653 passing, 0 failing.
