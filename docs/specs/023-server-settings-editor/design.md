# Design 023

Plan: [plan.md](plan.md). Data: [data-model.md](data-model.md).

## 1. `server/runtime/server-settings.js`

No dependencies (loaded by `main.js` before the runtime); `api/auth/oidc/config` is required inside
`oidcErrors` only.

| Export | Does |
|---|---|
| `KEYS`, `GROUPS` (`server`, `availability`, `sso`), `DEFAULTS`, `RANGES`, `LOG_LEVELS` | data model §2 |
| `fromUser(settings, mysettings)` | copies the keys of `mysettings.serverSettings` over `settings` (objects whole, merged over the current object so new fields keep defaults); ignores top-level copies |
| `pick(settings)` | the keys of `settings`, missing ones from `DEFAULTS` |
| `next(inUse, saved)` | `pick(inUse)` with `saved.serverSettings` over it |
| `validate(body, current)` | `{ value, errors }`; partial objects merged over `current` |
| `mergeSecrets(requested, current)` | OIDC: empty secret keeps the current one, `clearClientSecret` removes it |
| `oidcErrors(oidc, security)` | the start check as `[{ field, message }]` (field from the `oidc.<name>` prefix) |
| `sanitize(values)` | copy without `oidc.clientSecret`, with `clientSecretSet` |
| `changes(inUse, next)` | paths that differ (secret compared, never returned) |

## 2. `server/api/server-settings/index.js`

`init(runtime, secureFnc, checkGroupsFnc, options)`; `options.env` for tests, `options.listProjects`
(default `prjstorage.listProjects`, required lazily).

- `GET /api/server-settings` (admin): data-model §3. Projects: names of `listProjects()`; failure → `[]`.
- `POST /api/server-settings` (admin, JSON ≤ 1 MB): `validate(body, next)`; OIDC: `mergeSecrets`, then if
  enabled `oidcErrors(oidc, security in use)`; errors → 400, file unchanged. Else
  `saved.serverSettings[key] = value` for each sent key, write the file, answer §3. Nothing in
  `runtime.settings` changes (ADR-002).

## 3. `server/main.js`

After the scaling settings: `require('./runtime/server-settings').fromUser(settings, mysettings);` —
before the OIDC start check, the CORS setup and `runtime.init`.

## 4. `server/api/index.js`

- Mount the router next to `api/scale`.
- `POST /api/settings`: delete `serverSettings` and the top-level new keys from the body, put back the saved
  section; then OIDC guard: `oidcErrors(next.oidc, { secureEnabled, enableRefreshCookieAuth, userRole }
  of the body)` when `next.oidc.enabled` → 400 `oidc_conflict`, nothing written.
- `mergeUserSettings`: remove the four rate limits and `nodeRedUnsafeModules`.

## 5. Client

- `_helpers/server-settings.ts`: `SERVER_RANGES` (= server `RANGES`), `LOG_API_LEVELS`,
  `ServerSettingsForm`, `toServerForm(settings)`, `toServerBody(form, group)`,
  `checkServerForm(form, group)`, `parseLines` (origins, projects), `parseMapping` / `mappingText`
  (`group = value` lines).
- `_services/server-settings.service.ts`: `get()`, `save(body)`.
- `AppSettingsComponent`: tabs *Server*, *Availability*, *Single sign-on*, each with *Save*, field errors,
  restart notice (changes of the tab's keys); System tab gets *Refresh cookie sign-in* and its expiration
  (OK). The OK error `oidc_conflict` is shown as a message.
- `setup.component.ts` opens the dialog with `maxWidth: '96vw'`.

## 6. Responsive layout (ADR-004)

Classes in `app-settings.component.scss`: `.form-row` (flex, wrap, gap 10px 20px), `.fw-xs` 80 px,
`.fw-s` 120 px, `.fw-m` 170 px, `.fw-l` 260 px, `.fw-xl` 320 px, `.fw-full` 100 % — all `max-width:
100%`, inputs and selects `width: 100%` inside them. Tab content `max-width: 100%`, notes wrap. Media query
`max-width: 600px`: smaller padding, the dialog title smaller, two-column System tab stacked.
Every inline `style="width: …"` of the template is replaced by a class.
