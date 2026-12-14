# Design 020: Plugins installed locally on a gateway

Approved plan: [plan.md](plan.md). Data model: [data-model.md](data-model.md).

## Settings (`server/settings.default.js`, version 1.7 → 1.8)

```js
plugins: {
    autoInstall: true,
    installTimeout: 300,
    registry: '',          // npm registry or mirror URL for plugin installations, '' = npm's own setting
    offlineDir: ''         // folder of plugin bundles, '' = <packageDir>/offline; relative to packageDir
},
// gateway: { ..., plugins: ['node-opcua@2.149.0'] }   // installed at start (FUXA_GATEWAY_PLUGINS)
```

## `runtime/plugins/npm-runtime-service.js`

- `createRuntimeService({ packageDir, logger, registry, offlineDir, runNpmCommand })`.
- `bundleFileName(name, version)` → `name.replace(/^@/, '').replace('/', '-') + '-' + version + '.tgz'` (exported).
- `readBundleManifest(file)` → the `package/package.json` of a tarball (`tar.x` of that one entry into a
  temp folder), or throws (exported).
- `checkBundlePlatform(manifest)` → `null` when it fits or has no stamp, else the reason (exported).
- `installPackage(name, version, { timeoutMs })`:
  1. `file = <offlineDir>/bundleFileName(name, version)` exists → manifest name and version must match,
     platform must fit → `npm install --no-audit --no-fund --save-exact [--offline --ignore-scripts] <relative file>`;
  2. else `npm install --no-audit --no-fund --save-exact [--registry=<registry>] <name>@<version>`.
- `installFile(file, opts)` → copies the file to `offlineDir` under its `bundleFileName` (from its
  manifest, validated) when it isn't already there, then `installPackage(name, version, opts)`. Resolves
  `{ name, version }`.
- `packBundle(name, outDir)` → as ADR-002; the version is the one installed in this runtime (error when
  not installed); resolves the bundle path. npm runs as `npm install --no-audit --no-fund --save-exact
  [--registry] name@version` in the temp folder and `npm pack --ignore-scripts --pack-destination <outDir>`
  in the staged plugin folder.
- `getPaths()` also returns `offlineDir`.

## `runtime/plugins/install-errors.js` (new)

`create(packageDir)` → `{ get(), set(name, version, message), clear(name) }` on
`<packageDir>/plugin-errors.json` (written through a temp file, unreadable file = empty).

## `runtime/plugins/index.js`

- `init`: the manager gets `registry` and `offlineDir` from `settings.plugins`; `installErrors` comes
  from and goes to `install-errors.js` (`time` kept as ISO).
- `_installMissing(entries, where, { retryDelayMs })`: a plugin whose last failure is younger than the
  delay is skipped (logged at debug, not counted).
- `ensureInstalled(entries, { retryDelayMs })` → `{ installed: [names], missing: [names] }`.
- `status(entries)` → `{ installed: { name: version }, failed: [{ name, version, error, time }] }` for the
  names of `entries`: installed = found in the scan; otherwise failed with the kept error, or
  `'automatic installation is off'` / `'not installed'`.

## `gateway/settings.js`

`resolve()` adds `gw.plugins`: from `FUXA_GATEWAY_PLUGINS` (comma list) or `settings.gateway.plugins`,
each parsed by `parsePluginSpec('name@version' | { name, version })` (last `@` after position 0), invalid
ones dropped and returned in `gw.invalidPlugins` (logged by `gateway/index.js`).

## `gateway/agent.js`

- State: `serverPlugins` (last list from the hub or the cache), `pluginReport`, `reportDirty`,
  `versionWarned` (Set).
- `_mergedPlugins()` → local entries, plus the server entries whose name isn't local; a version
  difference logged once.
- `_applyConfig(projects | null, pluginList | undefined)`: `pluginList !== undefined` sets `serverPlugins`;
  chain `_ensurePlugins()` → `projects ? _applyConfigNow(projects, retry) : _restartWithoutDriver()`, where
  `retry` = something got installed.
- `_ensurePlugins()`: no-op when the merged list is empty or the plugins module lacks
  `ensureInstalled`; else `ensureInstalled(list, { retryDelayMs: 60000 })`, then `status(list)` (when
  present) → `pluginReport`, `reportDirty = true` when it changed.
- `_applyConfigNow(projects, retry)`: as before, and with `retry` an entry without `dev` counts as changed.
- `start()`: `_applyConfig(cached ? cached.projects : null, cached ? cached.plugins : undefined)`.
- `_onConfig`: new revision → cache `{ rev, projects, plugins }`, `_applyConfig(projects, plugins)`; same
  revision → `_applyConfig(null, plugins)`. `reportDirty = true` on each config (a new connection).
- `_startEntry`: when the device can't be created, `entry.error` = `driver not available` plus, from
  `plugins.requiredBy([type])` and the report, `: plugin '<name>' not installed (<error>)`.
- `_sendHealth`: items carry `error` when set; `plugins: pluginReport` added when `reportDirty` (then
  cleared); sent when there are items or a report.

## `runtime/gateway/hub.js`

`_onHealth`: `entry.error = item.error || null`; `message.plugins` (object) → `conn.plugins` with
`installed` (string values) and `failed` (max 100, strings cut at 500). `list()`: `plugins: conn.plugins || null`;
devices add `error`. Protocol comment updated.

## `server/scripts/plugins.js` and `npm run plugins`

```
npm run plugins -- list
npm run plugins -- install <name>@<version>
npm run plugins -- install --file <bundle.tgz>
npm run plugins -- remove <name>
npm run plugins -- pack <name> [--out <dir>]
options: --userDir <dir>  (as main.js; also the userDir environment)
```
Folders: `rootDir = userDir || server folder`, `workDir = userDir/_appdata || cwd/_appdata`; settings from
`workDir/settings.js` merged over `settings.default.js`; `packageDir = rootDir/_pkg`. `list` prints the
runtime packages (name, version, `bundle` when installed from a file), the errors of
`plugin-errors.json`, and the bundles in `offlineDir`. Exit code 1 on an error. The logic is in
`runtime/plugins/cli.js` (`run(argv, { settings, out, err })`) for tests.

## Client

- `PluginService.getGateways()` → `GET /api/gateways` (array; error → `[]`).
- Plugins page: below the cards, a "Gateways" panel when at least one gateway is connected: per gateway
  its id and either "all plugins installed" or each failed plugin `name@version: error`. Gateway with
  `plugins: null` (older): "no plugin report".
- Device map: for a device with `gateway`, the status dot's `matTooltip` is the device's `error` from
  `/api/gateways` (loaded with the device list, admin only, ignored on error).
- i18n `en.json`: `dlg.plugins-gateways`, `dlg.plugins-gateway-ok`, `dlg.plugins-gateway-noreport`,
  `dlg.plugins-gateway-offline` (not used: only connected gateways are listed).
