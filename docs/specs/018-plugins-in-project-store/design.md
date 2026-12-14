# Design 018: Installed plugins recorded in the project store

Status: Approved 2026-12-14 (the project owner approved the design and the following phases
together with the plan).

Approved plan: [plan.md](plan.md), with ADR-001 to ADR-004. Data shapes: [data-model.md](data-model.md).

## 1. Project store (WP-1)

### 1.1 Tables (both backends, created on every bind)

See [data-model.md](data-model.md) § 1. SQLite: added to the `_bind` script. PostgreSQL: a
the two statements appended to `ALARM_DDL`, which runs on every init, and added to `schema.sql`.
PostgreSQL's `PROJECT_TABLE_NAMES` (the tables a Repeater reader login must not read) is **not**
extended. That check refuses a login that can read a table of that name in *any* schema of the
database, and the generic names `plugins` and `storemeta` would refuse logins because of other
applications' tables. The list holds nothing confidential (amended during TASK-001).

### 1.2 Backend functions (`storage/sqlite/index.js`, `storage/postgres/index.js`)

```js
/** @returns {Promise<{ recorded: boolean, entries: PluginEntry[] }>} entries sorted by name */
getPluginList()
/** upsert one entry (name, version, group, type, module, custom); updated = now */
setPluginEntry(entry)
/** delete the entry of the name (no error when missing) */
removePluginEntry(name)
/**
 * Seed once: in one transaction, insert storemeta 'plugins.recorded' unless present, then the
 * entries not yet listed (ON CONFLICT DO NOTHING / INSERT OR IGNORE).
 * @returns {Promise<boolean>} false when the marker was already there (nothing written)
 */
seedPluginList(entries)
```

- PostgreSQL seed: `INSERT INTO storemeta (name, value) VALUES ('plugins.recorded', $1)
  ON CONFLICT (name) DO NOTHING RETURNING name` first in the transaction; no row returned →
  `ROLLBACK`, `false`.
- SQLite seed: inside `_transaction`: `SELECT` the marker; present → `false`; else insert rows and
  marker.
- `recorded` is `true` when the marker row exists.

### 1.3 Facade (`prjstorage.js`)

- Pass-through: `getPluginList`, `setPluginEntry`, `removePluginEntry`, `seedPluginList`. A backend
  without them: `{ recorded: true, entries: [] }`, and writes resolve without effect (so nothing
  ever seeds or installs).
- `pluginStore()`: returns an object with the four functions bound to the facade, which is what the
  runtime passes to the plugins module.
- `storeKey()`: `JSON.stringify` of `getCurrent()` without `project`. That's the backend type plus
  the SQLite file, or the PostgreSQL host, port, database, user and schema.
- **Merge on copy (ADR-004).** `_readPluginEntries(backend)` → entries or `null` (errors logged),
  and `_mergePluginEntries(target, entries)` → `setPluginEntry` for every name the target doesn't
  list. Errors are logged, never thrown. Called:
  - `switchTo`, cross-store branch, copy mode: entries read from `backend` **before** it is closed
    (same-backend case), written to `target` after `importTables` succeeded;
  - `_initWithCopy`: after `_copy(previous, target)`, before `previous.close()`;
  - `_copyLegacySqlite`: after `_copy(sqliteBackend, backend)` when rows were copied.
  The same-store project switch (first branch) and `use` / `empty` do nothing.
- `interface.md`: a section "Plugin list (spec 018)".

## 2. Plugins module (`runtime/plugins/index.js`, WP-2)

### 2.1 State

```js
var store = null;            // the plugin store of the open project store, or null
var installErrors = {};      // name → { message, time } of the last failed install on this server
var recorded = {};           // name → PluginEntry of the store list (last read)
```

### 2.2 `init(settings, logger, pluginStore)`

`manager` is created as today, then `return syncWithStore(pluginStore)`. The existing body (load
every installed plugin through `addPlugin(... refreshInstalled: false)`, wait for all) becomes
`_loadInstalled()`. One change (found during TASK-003): a plugin whose load fails now counts as
done. Before, the wait never ended, so `init-plugins-ok` was never emitted and the server never
started (FR-4).

### 2.3 `syncWithStore(pluginStore)`

```
store = pluginStore || null
if store:
    try:
        list = await store.getPluginList()
        if !list.recorded:
            seeded = await store.seedPluginList(_localEntries())          // § 2.5
            if seeded: log 'plugins: recorded N installed plugins in the project store'
            list = await store.getPluginList()
        recorded = byName(list.entries)
        await _installMissing(list.entries)                               // § 2.4
    catch err: log 'plugins: project store list unavailable: …' (the plugins start from the local scan)
plugins = _checkPluginsSupported()
await _loadInstalled()
```

It always resolves. `runtime/index.js` emits `init-plugins-ok` after it.

### 2.4 `_installMissing(entries)`

For each entry, in name order:

1. Validate (§ 2.6). Invalid → log, `installErrors[name] = 'invalid name or version'`, skip.
2. Installed locally? Yes when the name is in `manager.getInstalledPackages()` or in the server's
   own `node_modules` (`_scanInstalledPlugins().rootPackages`). Yes, different version → log
   `plugins: '<name>' is recorded at <v> in the project store, <w> is installed here (kept)`. Yes →
   next.
3. `settings.plugins.autoInstall === false` → log `plugins: '<name>@<v>' is recorded in the project
   store but not installed here (automatic installation is off)`, next.
4. Log `plugins: installing '<name>@<v>' recorded in the project store`, then
   `await manager.installPackage(name, version, { timeoutMs })`, where `timeoutMs` is
   `settings.plugins.installTimeout` (s, default 300) × 1000. Success → delete
   `installErrors[name]`, log. Failure → `installErrors[name] = { message, time }`, error logged.

### 2.5 `_localEntries()`

The direct dependencies of `_pkg/runtime/package.json` (`manager.getDirectPackages()`, new: name →
installed version, from each `node_modules/<name>/package.json`), plus the registry plugins whose
legacy folder `_pkg/<name>` exists. Each entry takes `group`, `type`, `module` from the registry
when known. Otherwise it is `{ group: 'service', type: name, module: '', custom: true }`. Plugins
in the server's own `node_modules` are never included.

### 2.6 Validation (`_validEntry(entry)`)

- name: `^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$`, at most 214 characters (npm's
  rule);
- version: `^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$` (an exact version or a dist-tag such as `latest`).
  Ranges and the characters `^ ~ < > | *` are refused: on Windows npm runs through `cmd.exe`,
  where they would be shell syntax.

### 2.7 Recording (ADR-003)

- `addPlugin(plugin, options)`: with `options.record`, after success,
  `store.setPluginEntry({ name, version: normalized.current, group, type, module, custom })`, and
  `recorded[name]` is updated. A failure is logged and not thrown.
- `removePlugin(plugin, options)`: with `options.record`, after success,
  `store.removePluginEntry(name)`, and `recorded` is updated.
- `api/plugins`: POST calls `addPlugin(req.body.params, { record: true })`, DELETE calls
  `removePlugin(req.query.param, { record: true })`. The permissions are unchanged.

### 2.8 `getPlugins()`

Each listed plugin gains `recorded` (version string from the store list, or `''`) and
`installError` (message or `''`). Recorded names the registry doesn't know are appended as
`custom: true` entries with `current` from the runtime packages (`''` if missing), so the dialog
shows them.

### 2.9 npm runtime service (`npm-runtime-service.js`)

- `installPackage(name, version, options)`: `options.timeoutMs` is passed to the command runner.
- `_runNpmCommand(cwd, args, { timeoutMs })`: a timer kills the process tree at the limit
  (Windows `taskkill /pid <pid> /T /F`, otherwise `child.kill('SIGKILL')`) and rejects with
  `npm install timed out after <s> s`, `code: 'npm_runtime_timeout'`. A timeout isn't retried by
  `_runNpmWithRecovery` (not a filesystem error).
- `getDirectPackages()`: the `dependencies` of the runtime `package.json` with their installed
  versions.
- The `runNpmCommand` option of tests receives `(args, options)`.

## 3. Runtime (WP-3)

### 3.1 `runtime/index.js`

- `init`: `plugins.init` is no longer started on its own. Instead:

```js
project.init(...).then(() => { emit('init-project-ok'); startPlugins(true); })
                 .catch(() => { log; startPlugins(false); });
function startPlugins(storeOpen) {
    pluginsStoreKey = storeOpen ? prjstorage.storeKey() : null;
    plugins.init(settings, logger, storeOpen ? prjstorage.pluginStore() : null)
        .then(() => events.emit('init-plugins-ok'))
        .catch(err => { logger.error('runtime.failed-to-init plugins'); events.emit('init-plugins-ok'); });
}
```

  The current code never emits `init-plugins-ok` when the plugins fail, so the server never
  starts. Emitting it in both cases is part of FR-4.
- `restart(clear)`, after `stop()` and the users store check, before `start()`:

```js
const storeKeyNow = prjstorage.storeKey();
if (storeKeyNow !== pluginsStoreKey) {
    pluginsStoreKey = storeKeyNow;
    await plugins.syncWithStore(prjstorage.pluginStore());
}
```

- `prjstorage` is already required by `runtime/index.js` (check; add it to the test stubs if it
  isn't).

### 3.2 Settings (`settings.default.js`)

```js
// Plugins recorded in the project store (spec 018): install the missing ones at start and on a
// project storage switch; installTimeout in seconds per plugin
plugins: { autoInstall: true, installTimeout: 300 },
```

`version` 1.6 → 1.7. Code reads `settings.plugins || {}` with these defaults, so an older
`settings.js` behaves the same.

## 4. Client (WP-4)

`client/src/app/plugins/plugins-list`: two columns, **Project store** (the recorded version, or
`-`) and the install error shown as a warning icon with the message as tooltip next to the status.
The `Plugin` model (`client/src/app/_models/plugin.ts`) gains `recorded?: string` and
`installError?: string`. i18n keys in `en.json`: `plugins.list-recorded` ("Project store"),
`plugins.list-recorded-title` ("Version recorded in the project store; servers that use this
store install it at start"), `plugins.list-install-error` ("Installation from the project store
failed").

## 5. Tests (WP-5)

| File | Cases | AC |
|---|---|---|
| `test/storage/pluginList.test.js` (new; SQLite always, PostgreSQL with `FUXA_TEST_PG`) | empty store → `recorded: false`; seed writes entries and marker, a second seed returns `false` and writes nothing; set/upsert/remove; tables untouched by project save/clear/export/import; two concurrent seeds (PostgreSQL) → one wins | AC-1, AC-5 |
| `test/storage/projectStorageSwitch.test.js` (extended) | switch with copy SQLite → SQLite file/PostgreSQL: target gains the source entries, target versions kept; `use` and `empty` copy nothing; same-store project switch untouched; start-time copy (`_initWithCopy`) merges | AC-8 |
| `test/plugins/pluginsStoreSync.test.js` (new; plugins module with a stubbed npm service and an in-memory store) | seed from direct packages only (not transitive, not root `node_modules`); missing installed at recorded version with `timeoutMs`; installed at other version kept and logged; autoInstall off → nothing installed, logged; failure → `installError`, next plugin still installed, `syncWithStore` resolves; invalid names/versions refused; no store → local scan only; `addPlugin`/`removePlugin` with `record` write the store, without it don't; `getPlugins` carries `recorded`/`installError` and unknown recorded names | AC-1–AC-7 |
| `test/plugins/npmRuntimeService.test.js` (extended) | timeout kills and rejects with `npm_runtime_timeout`, not retried; `getDirectPackages` | AC-4 |
| `test/runtime/pluginsStartOrder.test.js` (new, runtime with stubs) | `plugins.init` runs after `project.init` with the plugin store; `init-plugins-ok` also when plugins fail; `restart` syncs only when the store key changed | AC-2, AC-8 |

## 6. Docs (FR-10)

`docs/Settings.md` (Plugins: the store list, auto-install, the time limit, storage switch
behaviour; Project storage: the switch installs plugins), `docs/storage-schema.md` (`plugins`,
`storemeta`), `docs/index.md` Known limitations (gateways not covered; a plugin installed with npm
by hand is not recorded; the first start with missing plugins waits for the installs),
`CHANGELOG.md`, `server/runtime/project/storage/interface.md`, AGENTS notes.
