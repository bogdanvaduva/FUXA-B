# Data model 005

## `settings.daqstore` (mysettings.json)

| Field | Type | Meaning |
|---|---|---|
| `useProjectConnection` | boolean, optional | New. With `type: 'postgresql'`, use the project storage connection |
| `tableName` | string | As today: the table base name (default `data`) |
| `url`, `database`, `schema`, `credentials` | | As today; not saved while `useProjectConnection` is on |
| `reader` | `{ user, password, statementTimeout }` | As today, still used for the SQL queries |

## Database

No new table. With the option on, the DAQ table (`data`, or `data_p_<project>` for a named project) is created in
the project storage schema with the existing DAQ columns.

## `GET /api/settings`

`daqstoreStatus: { projectConnection: 'off' | 'used' | 'fallback-sqlite' }`
