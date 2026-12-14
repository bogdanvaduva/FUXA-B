# Tasks 018: Installed plugins recorded in the project store

Approved design: [design.md](design.md), [data-model.md](data-model.md). Tasks and their
implementation approved 2026-12-14 by the project owner together with the plan. One commit per task.

| Task | Content | WP | Status |
|---|---|---|---|
| TASK-001 | Store tables and backend functions, facade, merge on copy | WP-1 | Done |
| TASK-002 | npm runtime service: time limit, direct packages | WP-2 | Done |
| TASK-003 | Plugins module: sync, seed, install missing, recording, status | WP-2 | Done |
| TASK-004 | Runtime order, restart sync, settings | WP-3 | Done |
| TASK-005 | Client Plugins dialog; Build commit | WP-4 | Done |
| TASK-006 | Docs | WP-5 | Todo |

## TASK-001: Store (design § 1)

- **Given** a new SQLite store, **then** `getPluginList()` is `{ recorded: false, entries: [] }`.
- **Given** `seedPluginList([a, b])`, **then** both are listed and `recorded` is true; a second
  seed returns `false` and writes nothing.
- **Given** `setPluginEntry` twice for one name, **then** one row with the last version;
  `removePluginEntry` deletes it; removing a missing name doesn't fail.
- **Given** a project save, clear, export or import, **then** the plugin rows and marker are
  unchanged.
- **Given** a switch with copy to another store, **then** the target gains the source entries it
  lacked and keeps its own versions; `use`, `empty` and a same-store project switch change
  nothing; the start-time copy merges the same way (AC-8).
- **Given** PostgreSQL (`FUXA_TEST_PG`), **then** the same, and two concurrent seeds give exactly one
  `true`.

## TASK-002: npm runtime service (design § 2.9)

- **Given** an install that runs past `timeoutMs`, **then** it rejects with `npm_runtime_timeout`,
  the process is killed and it isn't retried.
- **Given** a runtime `package.json` with dependencies, **then** `getDirectPackages()` lists only
  those, with their installed versions.

## TASK-003: Plugins module (design § 2)

- **Given** a store never recorded, **then** the seed holds the direct runtime packages only (AC-5).
- **Given** recorded plugins missing locally, **then** each is installed at its recorded version with
  the time limit, before `syncWithStore` resolves (AC-2, AC-3).
- **Given** a plugin installed at another version, **then** it is kept and the difference logged.
- **Given** `autoInstall: false`, **then** nothing is installed and the missing ones are logged
  (AC-6).
- **Given** a failing install, **then** it is logged and kept as `installError`, the next plugin is
  still installed, and the sync resolves (AC-4).
- **Given** an invalid name or version in the store, **then** npm isn't called for it.
- **Given** `addPlugin`/`removePlugin` with `record`, **then** the store is written; without it,
  it isn't (AC-1).
- **Given** a list that matches the installed plugins, **then** no install runs (AC-7).
- **Given** `getPlugins()`, **then** each plugin carries `recorded` and `installError`, and recorded
  custom names are listed.

## TASK-004: Runtime (design § 3)

- **Given** the runtime init, **then** `plugins.init` gets the plugin store after `project.init`
  resolved, and none when it failed; `init-plugins-ok` is emitted also when plugins fail.
- **Given** `restart` after a switch to another store, **then** `plugins.syncWithStore` runs before
  `start()`; after a switch to another project of the same store, it doesn't (AC-8).
- **Given** `settings.default.js`, **then** `plugins.autoInstall` and `plugins.installTimeout` exist
  and the version is 1.7.

## TASK-005: Client (design § 4)

- **Given** the Plugins dialog, **then** it shows the recorded version and an install error; lint
  and build succeed; Build commit.

## TASK-006: Docs (FR-10)

- Settings, storage schema, Known limitations, CHANGELOG, `interface.md`, AGENTS notes; server
  and client suites pass.
