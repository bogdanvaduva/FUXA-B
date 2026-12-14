# Plan 018: Installed plugins recorded in the project store

Status: Approved 2026-12-14 (with FR-5 worded for the one-time recording, and FR-11 / AC-8 for storage switches, added at the plan gate).

Approved PRD: [prd.md](prd.md), approved 2026-12-14 with the proposed answers to open questions 1–7.

## Architecture

```
main.js ── FUXA.init ─────────────────────────────────────────────── init-runtime-ok ──► startFuxa (HTTP listen, runtime.start: devices …)
               │
runtime/index.js init
   project.init (opens the project store) ──┐
                                            ▼
   plugins.init(settings, logger, store)   (ADR-002: after the store, before init-plugins-ok)
     1. scan the local plugins (as today)
     2. store list  = store.getPluginList()                         (ADR-001)
        never recorded? → seed it once with the local runtime plugins (ADR-003)
     3. missing here = in the list, not installed locally
        autoInstall on → install each at its recorded version, with a time limit (ADR-002)
        autoInstall off → log them
        failure → log, keep the error for the Plugins dialog, go on
        different version installed → keep it, log the difference
     4. load the plugins (device.loadPlugin, as today) → init-plugins-ok
                                            
api/plugins POST / DELETE (admin, unchanged)
   addPlugin / removePlugin succeed → store.setPluginEntry / removePluginEntry   (ADR-003)
   GET → each plugin also carries recorded (in the store list) and installError

project store (SQLite file or PostgreSQL schema), store-wide, not per project (ADR-001):
   plugins   (name PK, version, value JSON: group, type, module, custom; updated)
   storemeta (name PK, value)  ── 'plugins.recorded' marks that the list was seeded
```

- **One list per project store.** Two new store-wide tables, on both backends: `plugins` holds one
  row per recorded plugin, and `storemeta` holds store-wide markers, the first being
  `plugins.recorded`. They have no `project_id`: plugins serve every project a server runs (PRD open
  question 1). They are outside `TableType`, so a project save, clear, export or import never touches
  them (FR-9). See [ADR-001](adr/ADR-001-store-wide-plugin-list.md).
- **Plugins start after the store and before the runtime.** `runtime/index.js` calls
  `plugins.init` once `project.init` has settled, with the store's plugin functions. It still emits
  `init-plugins-ok` (also when the store failed to open: then the plugins start from the local
  scan, as today). The runtime start and the HTTP listen already wait for `init-plugins-ok`, so
  missing plugins are installed before devices, alarms, scripts, scheduler and project runtimes
  start (FR-3). Each install has a time limit after which npm is stopped and the plugin counts as
  failed (FR-4). See [ADR-002](adr/ADR-002-install-before-start.md).
- **The list changes on two occasions only.** The list changes after an install or removal through
  the Plugins API succeeds, and once per store when it was never recorded (seed with the plugins
  installed in the runtime package folder). The seed is guarded by the `plugins.recorded` marker,
  written in the same transaction, so two servers starting together seed once. A scan never
  changes the list, and nothing is uninstalled because of it (FR-2, FR-5, PRD open question 3).
  See [ADR-003](adr/ADR-003-when-the-list-changes.md).
- **Settings.** `plugins.autoInstall` (default `true`) and `plugins.installTimeout` (seconds,
  default 300) in `settings.default.js`, with the settings `version` bumped (FR-7, open questions 4
  and 5).
- **Status for the dialog.** The plugins module keeps, per plugin, whether it is in the store
  list and the last install error on this server. `GET /api/plugins` adds `recorded` and
  `installError` to each plugin. A recorded custom plugin that the server doesn't know is listed
  too (FR-8).
- **High availability.** Every server installs at its start, whether it is active or standby, so a
  standby has the drivers when it takes over (FR-6). Running servers don't install live (open
  question 6).
- **Switching the project storage (FR-11).** A switch runs while the server runs: `prjstorage`
  copies or opens the project in the new store, then `runtime.restart` stops and starts the runtime.
  Two additions, see [ADR-004](adr/ADR-004-storage-switch.md):
  - after every successful **copy** to another store (live switch with copy, the copy at start when
    the storage type changed, the first copy of an old SQLite file to PostgreSQL), `prjstorage`
    adds the old store's recorded plugins that the new store doesn't list (versions already listed
    in the new store are kept). Opening an existing project or creating an empty one copies nothing;
  - `runtime.restart` compares the project store it last synced plugins with (type and
    connection, from `prjstorage.getCurrent()`) to the current one, as it already does for the users
    store. When it changed, it runs the plugin sync (seed once, install the missing ones, load)
    before `start()`, so the devices of the new store find their drivers. Switching to another
    project of the same store doesn't sync.
- **Gateways** are not changed (no project store).

## Work packages

| WP | Content | PRD |
|---|---|---|
| WP-1 | Store: tables `plugins` and `storemeta` on SQLite and PostgreSQL; `getPluginList`, `setPluginEntry`, `removePluginEntry`, `seedPluginList(entries)` (atomic with the marker); facade in `prjstorage`; additive list merge after every cross-store copy; `interface.md` | FR-1, FR-2, FR-6, FR-9, FR-11 |
| WP-2 | Plugins module: start sync (seed, missing, version difference, auto-install with time limit, errors kept), recording after API install/remove, `recorded` / `installError` in the list; npm runtime service: time limit on install | FR-1–FR-5, FR-7, FR-8 |
| WP-3 | Runtime: `plugins.init` after `project.init` settles; plugin sync in `runtime.restart` when the project store changed; settings `plugins.autoInstall`, `plugins.installTimeout`, settings version | FR-3, FR-7, FR-11 |
| WP-4 | Client: Settings → Plugins shows "in project store" and the install error; i18n `en.json` | FR-8 |
| WP-5 | Tests (both backends, PostgreSQL through `FUXA_TEST_PG`; plugins sync with a stubbed npm service; start order; storage switch with copy and with open); docs: Settings (Plugins, Project storage), storage schema, Known limitations, CHANGELOG, AGENTS | AC-1…AC-8, FR-10 |

## Risks and constraints

| Risk | Mitigation |
|---|---|
| The start waits for installs; with several missing plugins it can take N × the time limit | Only missing plugins are installed. Each has a time limit. The log names the plugin being installed. A store whose list matches the server installs nothing (AC-7). |
| Anyone who can write the store can make servers install npm packages | Same trust as project scripts in the store (PRD open question 5); `plugins.autoInstall: false` for locked-down sites; only names and versions from the store are passed to npm, as separate arguments (no shell text built from them). |
| A name or version from the store that isn't a valid npm package spec | Validated against npm's package name and version/range rules before install; invalid entries are logged and skipped. |
| Two servers seed at the same time | The marker and the rows are written in one transaction; the second server finds the marker and doesn't seed. |
| npm killed at the time limit leaves a half-written package | The npm runtime service already removes an incomplete package named in an error before retrying; a timed-out install is reported as failed and tried again at the next start. |
| A live storage switch waits for the installs of the new store | The switch request answers after the restart, as today; the Project storage dialog says plugins may be installed; each install has its time limit. |
| Upstream merges of `runtime/plugins` | The changes stay in a few functions (init, add, remove, list); the store access is passed in, not required. |
