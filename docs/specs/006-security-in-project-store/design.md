# Design 006: Security settings stored with the users

## 1. Values

`SECURITY_KEYS = ['secureEnabled', 'secureOnlyEditor', 'userRole', 'tokenExpiresIn', 'enableRefreshCookieAuth',
'refreshTokenExpiresIn', 'secretCode']`. Everything else stays local (FR-8): rate limits, Node-RED, HTTPS, OIDC, ...

## 2. `runtime/users/usrstorage.js` (PostgreSQL only)

* `_initPostgres` also creates `security_settings (name TEXT PRIMARY KEY, value TEXT)`.
* `backend()` → `'sqlite' | 'postgres'`.
* `getSecurity()` → the parsed `value` of row `name = 'security'`, or `null`.
* `setSecurity(values)` → upsert of the row, then `prjStoragePostgres.notifySecurity(pool)`.

## 3. `runtime/users/security-store.js`

| Function | Behaviour |
|---|---|
| `pick(settings)` | the `SECURITY_KEYS` that are defined |
| `sync(settings, storage, logger)` | SQLite → `{ source: 'local', changed: false }`. PostgreSQL, no row → generates `secretCode` when missing, `setSecurity(pick(settings))` → `{ source: 'seeded' }` (FR-3). Row → assigns its keys to `settings` → `{ source: 'store', changed, signOut }`, where `signOut` is true when `secureEnabled` turned on or `secretCode` changed (FR-2, FR-5) |
| `save(settings, storage)` | PostgreSQL → `setSecurity(pick(settings))` (FR-4) |

`users.syncSecurity()` and `users.saveSecurity()` call them with the users' settings and `usrstorage`.

## 4. Runtime

* `init`: `users.init()` → `_syncSecurity()` → `events.emit('init-users-ok')`. A sync error is logged, and the local values stay.
* `_syncSecurity()`: `users.syncSecurity()`; when `changed`, `api.reloadAuth()`; when `signOut` and security is on,
  `live.signOutAuthenticated(USERS_STORE_CHANGED)`.
* `restart`: after `users.reload()` for a new users store, `_syncSecurity()` runs before the tokens are bound to the new store.
* `onProjectStorageChange(change)`: `change.security` → `_syncSecurity()` only.
* `saveSecurity()`: `users.saveSecurity()`, exported for the API.
* `signOutUsers()`: `live.signOutAuthenticated(USERS_STORE_CHANGED)`, exported for the API.

## 5. Project storage PostgreSQL

* `notifySecurity(executor)`: `pg_notify(channel, { origin, schema, tables: [], security: true })`.
* Listener: a payload with `security: true` → `changeCallback({ security: true, tables: [] })`.

## 6. API

* `api.reloadAuth()`: `authJwt.init(secureEnabled, secretCode, tokenExpiresIn)`, `authApi.init(runtime, ...)`.
* `POST /api/settings`: after `mergeUserSettings`, `runtime.saveSecurity()` (a failure is logged, and the local save stands), then
  the restart. When `secureEnabled` turned on or `secretCode` changed, `runtime.signOutUsers()` (FR-5).
* `GET /api/settings`: unchanged, without `secretCode` (FR-7).

## 7. Client (FR-9)

* `HmiService.onSignInRequest: Subject<void>`.
* `onProjectAccessMessage`: `reason === 'forbidden'`, security on and no signed-in user → the toast text gets
  `msg.project-access-signin` ("Click to sign in"); a tap emits `onSignInRequest`.
* `HomeComponent` subscribes and calls `onLogin()`. After the sign-in, the socket reconnects (token change), and
  `project-access` granted clears the toast.

## 8. DAQ (spec 005)

`security_settings` is added to the project tables a DAQ table can't use.
