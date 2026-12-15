# Data model 023

## 1. `mysettings.json`

```json
{
    "language": "en",
    "...": "the keys written by OK, as before",
    "serverSettings": {
        "logApiLevel": "tiny",
        "heartbeatIntervalSec": 10,
        "allowedOrigins": ["http://localhost", "http://192.168.*"],
        "apiRateLimitWindowMs": 300000, "apiRateLimitMax": 1000,
        "authRateLimitWindowMs": 300000, "authRateLimitMax": 100,
        "daqEnabled": true, "daqTokenizer": 24,
        "deviceStaleReadWatchdog": false,
        "webcamSnapShotsCleanup": false, "webcamSnapShotsRetain": 7,
        "plugins": { "autoInstall": true, "installTimeout": 300, "registry": "", "offlineDir": "" },
        "nodeRedUnsafeModules": false,
        "ha": { "enabled": false, "node": "", "leaseSeconds": 15 },
        "runtimeProjects": ["line-2"],
        "oidc": { "enabled": false, "clientSecret": "…", "...": "every field of settings.oidc" }
    }
}
```

Only keys saved from a tab are present. `enableRefreshCookieAuth` / `refreshTokenExpiresIn` stay top-level
(OK, read by `main.js` as before).

## 2. Keys, groups and rules

| Group (tab) | Key | Rule |
|---|---|---|
| server | `logApiLevel` | one of `dev`, `combined`, `common`, `short`, `tiny`, `none` |
| server | `heartbeatIntervalSec` | integer 1–20 |
| server | `allowedOrigins` | list of at most 100; each `*` or `http(s)://host[:port]` (host may contain `*`), ≤ 200 characters |
| server | `apiRateLimitWindowMs` | integer 1000–86400000 |
| server | `apiRateLimitMax` | integer 10–1000000 |
| server | `authRateLimitWindowMs` | integer 1000–86400000 |
| server | `authRateLimitMax` | integer 5–100000 |
| server | `daqEnabled` | boolean |
| server | `daqTokenizer` | integer 0–8760 (hours, 0 = one file) |
| server | `deviceStaleReadWatchdog` | boolean |
| server | `webcamSnapShotsCleanup` | boolean |
| server | `webcamSnapShotsRetain` | integer 1–3650 (days) |
| server | `plugins.autoInstall` | boolean |
| server | `plugins.installTimeout` | integer 10–3600 (seconds) |
| server | `plugins.registry` | empty or `http(s)://` URL, ≤ 500 |
| server | `plugins.offlineDir` | text ≤ 500, no control characters |
| server | `nodeRedUnsafeModules` | boolean |
| availability | `ha.enabled` | boolean |
| availability | `ha.node` | text ≤ 128, no control characters (empty = `<hostname>:<pid>`) |
| availability | `ha.leaseSeconds` | integer 3–300 |
| availability | `runtimeProjects` | list of at most 100 distinct names, each 1–128 characters |
| sso | `oidc.enabled`, `autoProvisionUsers`, `linkExistingUsers`, `syncGroupsOnLogin` | boolean |
| sso | `oidc.displayName` | text ≤ 64 |
| sso | `oidc.issuer`, `redirectUri` | text ≤ 500 (checked by the OIDC start check when enabled) |
| sso | `oidc.clientId`, `scope`, `usernameClaim`, `fullnameClaim`, `groupsClaim`, `postLoginRedirect` | text ≤ 500 |
| sso | `oidc.clientSecret` | text ≤ 1000; never returned (`clientSecretSet`); `clearClientSecret: true` removes it |
| sso | `oidc.groupsMapping` | object of at most 200 `name → group` (text ≤ 128 or integer) |
| sso | `oidc.defaultRole` | text ≤ 64 or integer |
| sso | `oidc.tokenEndpointAuthMethod` | `client_secret_basic` or `client_secret_post` |
| sso | `oidc.clockTolerance` | integer 0–300 |
| sso | enabled OIDC | the start check (`api/auth/oidc/config.validate`) with the security settings in use |

Integers may come as numeric strings. Text is trimmed. Unknown keys are refused (`<key>: unknown setting`).
A partial object (`plugins`, `ha`, `oidc`) is merged over the value of the next start.

## 3. Answer of `GET` / `POST /api/server-settings`

```json
{
    "settings": { "<key>": "value at the next start (oidc.clientSecret → clientSecretSet)" },
    "running":  { "<key>": "value in use (same sanitizing)" },
    "changes":  ["heartbeatIntervalSec", "ha.enabled", "oidc"],
    "restartRequired": true,
    "env": { "FUXA_HA_ENABLED": "1" },
    "storageType": "postgres",
    "security": { "secureEnabled": true, "enableRefreshCookieAuth": true, "userRole": false },
    "projects": ["", "line-2"],
    "openProject": ""
}
```

`changes` holds leaf paths (`ha.enabled`), lists whole (`allowedOrigins`), and `oidc` as one entry.
Errors: `400 { error: 'invalid_settings', message, errors: [{ field, message }] }`.
`POST /api/settings`: `400 { error: 'oidc_conflict', message, errors }`.
