# Verify report 020: Plugins installed locally on a gateway

Date: 2026-12-14. Result: **green**, verification gate approved 2026-12-14.

Commits: `5a997a9c` (spec), `7fea513d` (feature and tests), `d7893b97` (Build), docs commit.

## Test runs

| Suite | Result |
|---|---|
| Server `npm test` with `FUXA_TEST_PG` (Windows, Node 22.23.3) | 1909 passing, 2 pending, 0 failing (baseline 1882: +27 new) |
| Client `node --test test/*.test.cjs` | 187 passing, 0 failing |
| Client lint (`npx eslint` on the 3 changed TypeScript files) | clean |
| Client `npm run build` | exit 0 (committed as Build `d7893b97`) |
| `test/gateway` + `test/plugins`, 3 runs in a row | 80 passing each time |

## Acceptance criteria

| AC | Evidence |
|---|---|
| AC‑1 local list before the cached devices, no main server | `gateway.test.js` › spec 020 › *installs the local and the cached lists before the cached devices start, without the main server* (0 devices created at the install call); *installs the local list at start without a cache*. Already installed plugins are not installed again: `pluginsStoreSync.test.js` › *spec 019: a gateway installs and loads…* (second call `installed: []`, no npm call). |
| AC‑2 command list/install/remove, invalid refused | `pluginsCli.test.js`: *installs name@version…*, *keeps the error of a failed install and exits 1*, *refuses an invalid name or a missing exact version without running npm*, *installs a bundle file, removes and packs*, *lists the plugins, their source, the last errors and the bundles*, *runs as npm run plugins with --userDir*. Manual: `npm run plugins -- list` and `install drv` (exit 1) on this checkout. |
| AC‑3 mirror, bundle without network | `offlineBundles.test.js`: *installs from the registry setting…*, *installs a stamped bundle … offline, without scripts and without the registry*, *refuses a bundle of another platform or another package before npm runs*, *packs an installed package with its dependency tree…*. Manual end-to-end with real npm: `chalk@4.1.2` packed and installed with the registry set to an unreachable address and an empty npm cache; `npm run plugins -- pack modbus-serial` (873 KB bundle, win32-x64) installed the same way, and `serialport`'s native binding ran (`SerialPort.list()`). |
| AC‑4 retry on restart/reconnect/same config, once a minute, only the driverless device restarts | `gateway.test.js` › *the same config again (restart, reconnection) ensures the plugins again and keeps them in the cache*; *a device without its driver is reported, and created again once its plugin got installed; the others keep running*; `pluginsStoreSync.test.js` › *a failed plugin is retried only after the delay…*, *the errors of a previous run are read back at start*. |
| AC‑5 cached list after a restart without the main server | `gateway.test.js` › *installs the local and the cached lists…* (cached `plugins` installed with no hub); cache content checked in *the same config again…*. |
| AC‑6 reported on the main server, cleared once installed, older peers | `gateway.test.js` › *a device without its driver is reported…* (`hub.list()` `plugins.failed` and device `error`, both cleared after the install); *an older gateway reports no plugins: null in the list*. Editor: Plugins page panel and device-map tooltip, covered by lint and build; not covered by an automated UI test. |
| AC‑7 local version wins, logged once | `gateway.test.js` › *the local version wins over the version of the main server, the difference is logged once*. |
| AC‑8 autoInstall off | `pluginsStoreSync.test.js` › *spec 020: status reports the installed and failed plugins of a list* (`automatic installation is off`); *spec 019: a gateway honors automatic installation off…* (no npm call, `missing` reported). The command does not depend on `autoInstall` (`pluginsCli.test.js`). |
| AC‑9 suites, lint, build, docs | Runs above. Docs: `docs/HowTo-Gateway.md` (*Plugins on a gateway*, *Sites without internet access*), `docs/Settings.md`, `docs/index.md` (Known limitations: one item changed, one added), `docs/Architecture.md`, `docs/storage-schema.md`, `CHANGELOG.md`, `AGENTS.md`. |

## Open points

- The editor parts (Gateways panel, tooltip) were checked by lint and build only, not in a running browser.
- The native-driver bundle was proven on Windows x64 only. Linux/ARM gateways need a bundle built on such a machine (documented). A plugin that needs two versions of the same dependency can't be bundled (error at `pack`, documented).
