# Plan 020: Plugins installed locally on a gateway

Status: Approved 2026-12-14 (plan, design, tasks, implementation and tests approved in advance). Implemented; see [verify-report.md](verify-report.md).

Approved PRD: [prd.md](prd.md). Open questions: 1 → both (gateway state and each device); 2 → the
command doesn't record in the project store; 3 → offline bundles carry the dependencies, see
[ADR-002](adr/ADR-002-offline-bundles.md).

## Architecture

```
gateway machine                                                       main server
───────────────                                                       ───────────
settings.gateway.plugins / FUXA_GATEWAY_PLUGINS ─┐  (ADR-001)
cached config { rev, projects, plugins } ────────┤  (FR-5)
config from the hub { rev, projects, plugins } ──┤
                                                 ▼
agent._applyConfig ── merge lists (local wins) ── plugins.ensureInstalled(list, { retryDelayMs })   (ADR-003)
        │                                             │
        │                                             ▼
        │                         npm-runtime-service.installPackage(name, version)               (ADR-002)
        │                           1. <offlineDir>/<name>-<version>.tgz?  → npm install --offline [--ignore-scripts]
        │                           2. else npm install [--registry <settings.plugins.registry>]
        │                         errors kept in <packageDir>/plugin-errors.json (shared with the command)
        ▼
  devices (re)started; a device without its driver is started again once a plugin got installed
        │
        └── health { items: [{ p, d, status, lastRead, error? }], plugins? } ───────► hub: conn.plugins,
                                                                       (ADR-004)       entry.error
                                                                                        GET /api/gateways
                                                                                        → Plugins page,
                                                                                          device map tooltip

npm run plugins -- list | install <name>@<version> | install --file <bundle.tgz> | remove <name>
                   | pack <name> [--out <dir>]                                                     (FR-2)
   → server/scripts/plugins.js → npm-runtime-service + plugin-errors.json (FUXA-B stopped)
```

- **Local list (FR-1, FR-7).** `settings.gateway.plugins` (array of `name@version` strings or
  `{ name, version }`) and `FUXA_GATEWAY_PLUGINS` (comma-separated `name@version`, replaces the setting)
  are resolved by `gateway/settings.js`. The agent installs the list at start, before the devices of
  the cached configuration, and merges it with the main server's list each time; the local version wins
  and a difference is logged once per name and version pair. See [ADR-001](adr/ADR-001-local-plugin-list.md).
- **Offline sources (FR-3).** `settings.plugins.registry` (npm `--registry`) and
  `settings.plugins.offlineDir` (default `<packageDir>/offline`). A bundle there named as `npm pack`
  names it is used first. `npm run plugins -- pack <name>` builds a bundle with the full dependency
  tree on a machine with network access and the same platform. See [ADR-002](adr/ADR-002-offline-bundles.md).
- **Retry (FR-4, FR-5).** Every list application installs what is missing: at start, on every config
  (also when the revision is unchanged, so on every reconnection), with the cached list after a restart.
  A plugin that failed is retried at most once a minute. When something got installed, the devices that
  have no driver are created again; the others keep running. See [ADR-003](adr/ADR-003-retry-and-state.md).
- **Report (FR-6).** The gateway adds `plugins: { installed, failed }` to its health message when the
  state changed and after each (re)connection, and `error` to a device item that has no driver. The hub
  keeps both and `GET /api/gateways` returns them. The editor shows them on the Plugins page (one card
  per gateway) and as the tooltip of the device status in the device map. Older peers ignore the fields.
  See [ADR-004](adr/ADR-004-report-in-health.md).
- **Command (FR-2).** `server/scripts/plugins.js` (`npm run plugins -- …`) resolves the folders like
  `main.js` (`--userDir`, `userDir` environment), reads the settings and uses `npm-runtime-service`
  directly; it never loads drivers and never opens the project store. On a server it doesn't record.
- **Settings (FR-8).** `plugins.autoInstall` off: no automatic installation; the report still lists the
  missing plugins (error `automatic installation is off`). `installTimeout` applies to every source.
  `settings.default.js` version bumped.
- **Safety (FR-9).** The existing `_validEntry` check runs on every list entry, command argument and
  bundle name and version read from the bundle's `package.json`.

## Not changed

Server-side plugin sharing (specs 018/019), the hub's `plugins` list in the config, and the Plugins API.

## Risks

- Native drivers in a bundle only run on the same OS, CPU architecture and Node ABI. The bundle carries
  a stamp and is refused on a mismatch (ADR-002).
- Running the command while FUXA-B runs can race its npm queue: the docs say to stop FUXA-B first.
