# Tasks 020

Design: [design.md](design.md). Each task: code, tests, then the next.

## TASK-001 Install sources: registry, offline bundles, pack (FR-3, FR-9)
`npm-runtime-service.js`: `registry`, `offlineDir`, `bundleFileName`, `readBundleManifest`,
`checkBundlePlatform`, `installPackage` order, `installFile`, `packBundle`; settings `plugins.registry`,
`plugins.offlineDir`, version 1.8.
- **Given** a bundle for name@version in `offlineDir`, **when** it is installed, **then** npm gets
  `--offline --ignore-scripts` and the relative file, never the registry.
- **Given** a stamp of another platform, **then** the install is refused before npm runs.
- **Given** `registry` and no bundle, **then** npm gets `--registry=<url>`.
- **Given** an installed package, **when** packed, **then** the tarball holds its dependencies in its own
  `node_modules`, `bundleDependencies` and the stamp (npm stubbed; tar real).

## TASK-002 Errors on disk, retry delay, status (FR-4, FR-8)
`install-errors.js`; plugins module `ensureInstalled(list, { retryDelayMs })` → `{ installed, missing }`,
`status(list)`.
- **Given** a failed install, **when** ensured again within the delay, **then** npm isn't called; after
  it, it is.
- **Given** an error, **then** `plugin-errors.json` holds it; a later success removes it.
- **Given** `autoInstall` off, **then** `status` reports the plugin failed with `automatic installation is off`.

## TASK-003 Gateway local list, merge, retry, cache, device restart (FR-1, FR-4, FR-5, FR-7)
`gateway/settings.js` `plugins`; `gateway/agent.js`.
- **Given** a local list and no main server, **when** the gateway starts with a cache, **then** the list
  and the cached list are installed before the cached devices start.
- **Given** the same config revision again, **then** the list is ensured again.
- **Given** a device created without driver and a later successful install, **then** only that device is
  created again.
- **Given** the same plugin locally and from the server at different versions, **then** the local one is
  installed and a warning logged.

## TASK-004 Report in health, hub, API (FR-6)
- **Given** a plugin report, **then** the hub's `list()` returns it with the device errors; an older
  gateway gives `plugins: null`.

## TASK-005 Command `npm run plugins` (FR-2)
`runtime/plugins/cli.js`, `scripts/plugins.js`, `package.json` script.
- **Given** `list`, `install`, `install --file`, `remove`, `pack`, **then** the runtime service gets the
  matching call and the output lists versions, errors and bundles; an invalid spec exits 1 without npm.

## TASK-006 Editor (FR-6)
Plugin service, Plugins page panel, device-map tooltip, `en.json`; lint, build.

## TASK-007 Docs (FR-10)
HowTo-Gateway, Settings, Known limitations, CHANGELOG, AGENTS notes; verify report.
