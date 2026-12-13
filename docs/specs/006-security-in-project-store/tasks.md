# Tasks 006

| Task | Content | Acceptance |
|---|---|---|
| TASK-601 | `usrstorage` table, `getSecurity`/`setSecurity`/`backend`; `security-store.js`; `users.syncSecurity`/`saveSecurity` | **Given** a store with values, **then** sync applies them (AC-1). **Given** none, **then** the server's are stored (AC-2). **Given** SQLite, **then** nothing changes (AC-8). |
| TASK-602 | Runtime: sync at init and after a users store change, `onProjectStorageChange({ security })`, `saveSecurity`, `signOutUsers`; project storage `notifySecurity` and listener; `api.reloadAuth` | **Given** a notification, **then** the new duration applies without a restart (AC-3). **Given** the same secret, **then** a token from A is accepted by B (AC-5). |
| TASK-603 | `POST /api/settings`: save to the store, sign out on secret change or security on | **Given** a secret change, **then** the old token is refused and the sockets are signed out (AC-4). **Then** the secret isn't in `GET /api/settings` (AC-6), and the rate limits stay local (AC-7). |
| TASK-604 | Client: Sign in from the "no access" message | **Given** a guest refused, **then** the message offers Sign in and opens the login (AC-9). |
| TASK-605 | Docs, CHANGELOG, build, verify report | AC-10. |
