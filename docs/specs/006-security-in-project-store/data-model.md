# Data model 006

## PostgreSQL storage schema: `security_settings`

| Column | Type | Content |
|---|---|---|
| `name` | TEXT PRIMARY KEY | `'security'` |
| `value` | TEXT | JSON: `{ secureEnabled, secureOnlyEditor, userRole, tokenExpiresIn, enableRefreshCookieAuth, refreshTokenExpiresIn, secretCode }` |

## NOTIFY payload (channel of the project storage)

`{ origin, schema, tables: [], security: true }`

## SQLite

Unchanged: `mysettings.json`.
