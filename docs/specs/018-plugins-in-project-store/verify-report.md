# Verify report 018: Installed plugins recorded in the project store

Date: 2026-12-14. Gate: **approved by the project owner 2026-12-14**, with the PostgreSQL tests and the manual end-to-end check still to be run (open items).

## Runs

| Suite | Result |
|---|---|
| `server/` `npm test` (Node 22, Windows) | 1764 passing, 97 pending, 0 failing |
| `client/` `node --test test/*.test.cjs` | 187 passing, 0 failing |
| `client/` `npm run build` | succeeds (Build commit 061c45dd, version 1.3.7-3464) |
| PostgreSQL tests (`FUXA_TEST_PG`, `test/compose.postgres.yml`, 2026-12-14) | full suite **1859 passing, 2 pending, 0 failing**. The first run found 9 failures, fixed in a follow-up commit: the function lookup of spec 017 compared schema ids with names (`n.oid = ANY (current_schemas(true))`, now `n.nspname`), which failed every PostgreSQL visibility query; the spec 018 test reached a reloaded copy of the backend module; the ADR-005 lock test read the JSON text as an object (the lock itself was right) |
| A real `npm install` from the registry | **not run**: npm is stubbed in the tests (the time limit is tested on a real child process) |

## Acceptance criteria

| AC | Evidence | Status |
|---|---|---|
| AC-1 (recording) | `pluginsStoreSync.test.js` "records installs and removals made through the Plugins API, not other loads"; `pluginList.test.js` "SQLite: lists, seeds once, upserts and removes…" | Pass |
| AC-2 (copied SQLite file → installed before devices start) | `pluginsStoreSync.test.js` "installs the recorded plugins missing here at their version, with the time limit"; `pluginsStartOrder.test.js` "starts the plugins after the project store, with its plugin list". The runtime start waits for `init-plugins-ok` (unchanged). An OPC UA device connecting after a real install wasn't run. | Pass at unit level; end to end not run |
| AC-3 (two servers on PostgreSQL) | One list per store (`pluginList.test.js` PostgreSQL tests, including the concurrent seed) | Pass |
| AC-4 (failed install) | "a failed install is logged and shown, the next plugin is still installed, the start goes on"; `npmRuntimeService.test.js` "kills a command that runs past its time limit", "does not retry a timeout"; "a store that fails to answer is logged and the start goes on" | Pass |
| AC-5 (seed of an existing installation) | "seeds a store never recorded with the plugins installed on purpose here" (direct packages only, not transitive ones, seeded once) | Pass |
| AC-6 (automatic installation off) | "with automatic installation off, installs nothing and logs the missing plugins" | Pass |
| AC-7 (regression) | "installs nothing when the list matches the installed plugins"; full suites pass | Pass |
| AC-8 (storage switch) | `pluginList.test.js` "a switch with copy adds the source plugins…", "a copy to a store never recorded…", "opening the project of the other store copies nothing…", "another project of the same store shares the list" (SQLite file to SQLite file, the same code path as SQLite ↔ PostgreSQL); `pluginsStartOrder.test.js` "syncs the plugins before the restart only when the project store changed". SQLite ↔ PostgreSQL and the copy at start: PostgreSQL tests pass. | Pass |

## Changes found during implementation (in the design)

- PostgreSQL's reader-login check doesn't list `plugins` / `storemeta`. That check looks in every
  schema, so the generic names would refuse logins because of other applications' tables.
- A plugin that fails to load no longer keeps the server from starting (the old wait never ended).
- The dialog keys use the existing `dlg.plugins-` prefix, and the dialog shows a third version box
  on each card.

## Documentation (FR-10)

`docs/Settings.md` (Plugins and the project store, settings, switch behaviour, trust),
`docs/storage-migration.md`, `docs/storage-schema.md`, `docs/index.md` Known limitations,
`CHANGELOG.md`, `server/runtime/project/storage/interface.md`, AGENTS notes (local). Done.

## Open items

- Done 2026-12-14: the PostgreSQL tests ran (see Runs).
- A manual end-to-end check: record `node-opcua` on one server, copy `project.fuxap.db` to a
  server without it, start it and check that the OPC UA device connects.
- On Linux the time limit kills the npm process, but not processes npm started (e.g. a native
  build). They end on their own.
