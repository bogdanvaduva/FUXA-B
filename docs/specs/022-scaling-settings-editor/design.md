# Design 022 — Scaling settings in the editor

PRD: [prd.md](prd.md), plan: [plan.md](plan.md), data: [data-model.md](data-model.md).
Status: Approved 2026-12-15 (with the PRD).

## 1. Server module `runtime/scale/settings.js`

No dependencies; loaded by `main.js`, `runtime/utils.js` and `api/scale` whatever the scaled mode.

| Function | Purpose |
|---|---|
| `KEYS` | `['scale', 'liveValues', 'daqQueue']` |
| `fromUser(settings, mysettings)` | At start (`main.js`), after the other user settings: each key present in `mysettings` is merged over `settings` (deep for `scale.redis` and `scale.streamMaxLen`). Returns `settings`. |
| `validate(body)` | `{ value, errors }`. `body` holds any of the three keys. Each field is checked by the rules of data-model §2; `errors` is `[{ field, message }]`; `value` holds the accepted fields, numbers as integers, strings trimmed. Unknown fields are ignored. |
| `mergeSecrets(requested, saved)` | The `scale.redis` to save: the password is the requested one, else (no `clearPassword`) the saved one, or the one in the saved URL; the same for `sentinelPassword` (`clearSentinelPassword`); `tls: true` keeps a saved TLS options object. The flags are not saved. |
| `sanitizeScale(scale)` | The copy for the browser: no `password`, `sentinelPassword` or password in `url`; `passwordSet`, `sentinelPasswordSet`; a TLS object becomes `true` with `tlsOptions: true`. |
| `next(inUse, saved)` | The three keys at the next start: `fromUser(copy of inUse, saved)`. |
| `changes(inUse, next)` | The paths that differ, except `liveValues.windowMs` (applied at once), e.g. `['scale.enabled', 'scale.redis.password']`; values of secrets never appear. |

`runtime/utils.js` `getSanitizedSettings` uses `sanitizeScale` for `settings.scale` (FR-4); `api/index.js`
`getPublicSettings` deletes `scale`.

## 2. API (`api/scale/index.js`), administrators only (401 otherwise)

`init(runtime, secureFnc, checkGroupsFnc, options)`; `options.ping(redis)` replaces the Redis PING in tests
(default: `require('../../runtime/scale/redis').ping`, loaded on first use).

### `GET /api/scale/settings` → 200

```json
{
  "settings": { "scale": { "...sanitized, next start" }, "liveValues": { "windowMs": 100 }, "daqQueue": { } },
  "running": { "enabled": false, "role": "both", "node": "host:1881", "state": "off", "reason": null },
  "next": { "role": "both", "node": "host:1881" },
  "env": { "FUXA_ROLE": "worker" },
  "storageType": "postgres",
  "restartRequired": false,
  "changes": []
}
```

- `settings`: `next(runtime.settings, saved)`, `saved` = the three keys of `mysettings.json` (missing
  file or keys: the settings in use).
- `running`: `runtime.scale.status()` (off: `enabled false` and the configured role/node).
- `next`: `runtime/scale/index.js` `config(next settings, process.env)` role and node (FR-6).
- `env`: the set variables among `FUXA_ROLE`, `FUXA_NODE`, `FUXA_HA_NODE`.

### `POST /api/scale/settings`

Body: any of `scale`, `liveValues`, `daqQueue` (`scale.redis` may hold `password`, `clearPassword`,
`sentinelPassword`, `clearSentinelPassword`).

1. `validate(body)`; errors → 400 `{ error: 'invalid_settings', message, errors }`, nothing written.
2. Read `mysettings.json` (missing → `{}`), merge the accepted keys over the saved ones (or the ones in
   use when not saved yet), `mergeSecrets` for `scale.redis`, write the file (4-space JSON).
3. `liveValues` saved → `runtime.settings.liveValues = saved value` (applies at once, FR-7).
4. Answer as `GET`.

### `POST /api/scale/test-redis`

Body `{ redis }`. Validated as `scale.redis` (400 on errors); `mergeSecrets` with the saved Redis; one PING
with a 10 s limit → 200 `{ ok: true, ms }`; failure → 502 `{ error: 'redis_unreachable', message }`
(password never in the message: the address is masked). Nothing is saved.

## 3. `/api/settings` (FR-10)

`POST /api/settings` deletes `scale`, `liveValues`, `daqQueue` from the body and puts back those of the
saved file, as for `storage`. `mergeUserSettings` doesn't touch them.

## 4. Start (`main.js`)

After reading `mysettings.json`: `require('./runtime/scale/settings').fromUser(settings, mysettings)`.

## 5. Client

- `_services/scale-settings.service.ts`: `get()`, `save(body)`, `testRedis(redis)` on the routes above
  (`EndPointApi.getURL()`).
- `_helpers/scale-settings.ts` (pure, tested with `node --test`): `ScaleSettingsForm` type, `toForm(settings)`
  (Sentinels as text `host:port, host:port`), `toBody(form)` (back, the password only when typed),
  `checkForm(form)` → `[{ field, message }]` with the same ranges as the server, `parseSentinels(text)`.
- `AppSettingsComponent`: tab *Scaling* (after *Project storage*), loaded from `GET`, with:
  - *In use* line (running state, reason when waiting), project storage type (warning unless PostgreSQL),
    environment overrides, *restart needed* with the changed settings;
  - scaled mode, role, node; Redis: mode (address / Sentinel), address, Sentinels, master name, password
    (placeholder *(saved)*, *clear* box), Sentinel password, TLS, prefix;
  - intervals and stream lengths (advanced block), live-value window, history queue;
  - buttons *Test Redis* and *Save*; field errors from `checkForm` or from the 400 answer under the fields.
  - The dialog's OK doesn't send the tab (the tab has its own Save).
- i18n keys `dlg.app-settings-scale*` and `msg.scale-*` in `en.json`.
