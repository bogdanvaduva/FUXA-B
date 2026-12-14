# ADR-004: A storage switch merges the list on copy and brings the plugins in line before the runtime restarts

Status: Accepted 2026-12-14.

## Context
The project storage can change while the server runs (Settings → Project storage, `/api/projects`)
and at start when `settings.storage.type` changed by hand. Each is a copy of the project to the new
store, or the opening of a project, or a new empty project in it, followed by
`runtime.restart`. `plugins.init` runs only once per process, so without this ADR a switch would
leave the server with the old store's plugins and never install the new store's. A store can
hold no plugins and the other a few, in either direction.

## Decision
* **Copy carries the list, additively.** After a successful copy to another store, `prjstorage`
  reads the source store's plugin list and writes every entry the target doesn't list
  (`setPluginEntry`). Entries the target already lists keep the target's version. This runs in the
  three copy paths: the live switch with copy, `_initWithCopy` at start, and `_copyLegacySqlite`.
  A failure to merge is logged and doesn't fail the copy. Opening a project (`use`) or creating an
  empty one copies nothing. A switch between projects of the same store doesn't touch the list.
* **Sync before the restart starts.** The runtime keeps the key of the project store its plugins
  were last synced with (backend type plus `describe()` connection: SQLite file, or PostgreSQL
  host, port, database and schema). `runtime.restart`, after `stop()` and before `start()`, compares
  it with the current store. When it differs, it runs `plugins.syncWithStore(store)`, which does
  the same seed, install and load as at start (ADR-002, ADR-003), with `plugins.autoInstall` and the
  time limit.
* The old store's list is never changed by a switch, and nothing is uninstalled.

## Consequences
* SQLite without plugins → PostgreSQL with a few, opening its project: the server installs the few
  during the switch; the SQLite list stays empty.
* SQLite with plugins → PostgreSQL, copying the project: PostgreSQL's list gains the SQLite plugins.
  Other servers of that store install them at their next start.
* PostgreSQL → SQLite: the same rules, in the other direction.
* A store that was never recorded is then recorded once with the plugins installed on this
  server, after the merge, as at start.
* A live switch takes longer when plugins are missing. The request answers after the restart, as it
  does today.
