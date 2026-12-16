# Verify report 025 — The product is called bSCADA

Date: 2026-12-16. Gate: **green**, approved by the project owner on 2026-12-16 ("approved, close spec 025"). Spec closed.

Commits: spec `416ba9eb`, TASK-001 `24d93485` (code) and `f7b18bbc` Build (client build, favicon,
package names), ADR-001 amendment `f520cab0`, TASK-002 `c75b2589` (docs).

## Runs

| Check | Result |
|---|---|
| Server suite with `FUXA_TEST_PG` and `FUXA_TEST_REDIS` (Windows, Node 22.23.3, HEAD `c75b2589`) | 2129 passing, 2 pending, 0 failing (same as the baseline) |
| Client `node --test test/*.test.cjs` | 219 passing, 0 failing (213 before + 6 in `brand.test.cjs`) |
| ESLint on the changed TypeScript files (TASK-001) | clean |
| `mkdocs build --strict` (mkdocs 1.6.1, mkdocs-material, mkdocs-redirects) | built, no warnings |
| Chromium on the committed build (test server on port 1881, empty data folder) | every check below passed; only console error: the 401 before sign-in |
| Upgrade from the version before the rename (`380ba70d`), SQLite and PostgreSQL store | both passed (AC-7) |
| Desktop app laid out as electron-builder packages it (Electron 39.8.10, `bSCADA.exe`, `resources/app`) | profile folder `%APPDATA%\FUXA` (AC-4) |

## Acceptance criteria

| AC | Evidence | Result |
|---|---|---|
| AC-1 no "FUXA-B" left | `brand.test.cjs` test 1 over every tracked text file (`git ls-files`, no binaries, `node_modules`, `dist`): allowed only in the CHANGELOG, specs 001–024, this spec, the repository / site / raw links, the clone folder `cd FUXA-B/server`, the old name quoted where the docs explain the rename, and the mkdocs redirect key | Pass |
| AC-2 built app shows bSCADA | Chromium: tab title `bSCADA`, loading text `bSCADA. Loading...`, help title `bSCADA Help`, About dialog `bSCADA / Version 1.3.7-3535 / Based on FUXA by frangoteam`, tutorial title present, no "FUXA-B" in the page; device table type `bSCADA server`, type list `Remote bSCADA server`; language files checked by `brand.test.cjs` test 2 (side menu and About title in all 13 languages) | Pass |
| AC-3 server log | `bSCADA V.1.3.7-3537`, `bSCADA init in 466ms`, `bSCADA started!`; no "FUXA-B" in the log | Pass |
| AC-4 desktop name and old folders | Static: `productName` bSCADA, windows / dialogs / menu texts bSCADA (`brand.test.cjs` test 5 checks the `setPath('userData', …)` line runs before `ready`). Run: the app laid out like a packaged build (`bSCADA.exe`, `package.json` with `productName: "bSCADA"`, so `app.isPackaged` is true) created `%APPDATA%\FUXA` (Cache, Local Storage, …); the same build **without** the `setPath` line created `%APPDATA%\bSCADA`, i.e. an installed app would have lost its profile. Neither folder existed before; both were removed afterwards. `electron .` (development) uses `%APPDATA%\fuxa` either way (package name `fuxa`, kept). `fuxa-app` / `FUXA-Project` folder names are unchanged in `main.js`. An NSIS installer was not built | Pass |
| AC-5 docs site | `mkdocs build --strict` clean; `<title>bSCADA Documentation`; footer `bSCADA — based on FUXA by frangoteam`; Chromium: `/FUXA-B/Using-FUXA-B/#moving-dialogs` lands on `/FUXA-B/Using-bSCADA/#moving-dialogs` and the anchor exists; `HowTo-Remote-FUXA/` and the other page URLs are unchanged (200) | Pass |
| AC-6 same test numbers | Server 2129 / 2 pending / 0 failing; client 213 earlier tests still pass, 6 new; tests changed for product texts only: `test/scale/loadtest.test.js` (`# bSCADA load test`) | Pass |
| AC-7 data of the previous version | Script: the server of `380ba70d` (worktree, same `node_modules`) starts on a new data folder with a persisted `secretCode`, signs in `admin`, saves a project with a new device, adds the user `olduser`, reads project / users / settings; then the renamed server starts on the same folder. **SQLite**: same files (`project.fuxap.db`, `users.fuxap.db`, …); the old token answers 200 on `/api/project`, `/api/users`, `/api/settings`; project and users identical; settings identical except `appDir` / `httpStatic` (the two install folders); `olduser` signs in. **PostgreSQL** (test store, own schema with the project, users and `security_settings` tables, dropped afterwards): same results | Pass |
| AC-8 no technical name renamed | Occurrences in code (not docs, translations, build output, lock files) at `416ba9eb` and HEAD are equal for every protected name: `fuxa_refresh` 7, `fuxa_oidc_state` 5, `x-fuxa-unauthorized` 7, `FUXA_ROLE` 19, `FUXA_GATEWAY` 35, `FUXA_TEST_PG` 43, `FUXA_TEST_REDIS` 14, `fuxa_ha_lease` 7, `fuxa_presence` 4, `fuxa_project` 6, `fuxa_nodes` 4, `fuxa_shard` 6, `project.fuxap.db` 29, `users.fuxap.db` 11, `alarms.fuxap.db` 12, `.fuxap` 72, `fuxa_element_visib` 29, `fuxa_reader` 7, `fuxaScriptAPI` 1, `'FuxaServer'` 17, `'FuxaRemote'` 7, `fuxaBundle` 12, `node-red-contrib-fuxa` 13, `functionGlobalContext.fuxa` 17, `com.frangoteam.fuxa` 1, `fuxa-app` 2, `fuxa-headless-data` 1, `FUXA_` 142. The generic counts differ only by the intended lines: the client / server npm names (ADR-001 amendment), the Linux `executableName`, the `setPath` line and its comment, the two `DEVICE_TYPE_LABELS` keys. `brand.test.cjs` test 3 keeps checking the protected names | Pass |
| AC-9 names that stay listed | `docs/Code-Architecture.md` section "Names that stay fuxa" (links data-model.md), Known limitations entry in `docs/index.md`, AGENTS.md brand rule (AGENTS.md is in `.gitignore`: updated locally) | Pass |

## Notes

- ADR-001 was amended during TASK-001 (approved): the client and server npm packages are `bscada` /
  `bscada-server`; the desktop package keeps `fuxa` because it names the `electron .` profile folder.
- Kept on purpose (design §1): `FUXA Server` (built-in device), `FUXA Project DB` / `FUXA App DB` (Repeater
  entries, stored values), the `frangoteam/fuxa` Docker image text on the Node-RED page, `/usr/src/app/FUXA`
  container paths, links to upstream.
- `SECURITY.md` is upstream's policy and still sends reports to `dev@frangoteam.org`: left as it is, for the
  owner to decide.
- `CONTRIBUTING.md` was edited by the owner during the work (clone URL `<your-username>/bSCADA.git`, local docs
  URL `/bSCADA/`); the local `mkdocs serve` address stays `/FUXA-B/` until `site_url` changes.
- Two older strict-build warnings were fixed in TASK-002 (image file name case, a link outside the docs).
- The client shows the version stamped at its Build commit (3535), the server the current commit count (3537):
  expected with the version scheme.
