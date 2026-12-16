# ADR-003 — The desktop app is identified as bSCADA and copies its old folders once

Status: Accepted 2026-12-16. Supersedes spec 025 ADR-003 (which pinned the old profile folder).

## Context

The desktop app keeps two folders of its own; the projects themselves are in folders the user chose
(listed in `config.json`):

| Folder | Old | Holds |
|---|---|---|
| Chromium profile (`userData`) | `<appData>/FUXA` packaged, `<appData>/fuxa` with `electron .` | the editor's local storage (sign-in, view settings), cookies |
| App config | `<appData>/fuxa-app` | `config.json`: recent projects, auto-start, full screen, right click, text selection |

`<appData>` is `%APPDATA%` on Windows, `~/Library/Application Support` on macOS, `~/.local/share` (config
folder) / `~/.config` (Electron `appData`) on Linux.

## Decision

- `build.appId` `com.bogdanvaduva.bscada`, npm name `bscada`.
- Profile folder `<appData>/bSCADA` packaged, `<appData>/bscada` with `electron .`; config folder
  `<appData>/bscada-app`. Default name offered for a new project folder: `bSCADA-Project`.
- Module `app/electron/migrate-profile.js`, `migrateFolder(oldDir, newDir, { skip })`, run
  synchronously at the top of `main.js`, before `app.setPath('userData', …)` and before `app` is ready:
  - does nothing when `newDir` exists (already migrated, or a fresh install that started once) or
    `oldDir` does not exist;
  - otherwise copies `oldDir` to `newDir + '.migrating'` (skipping Chromium caches and lock files:
    `Cache`, `Code Cache`, `GPUCache`, `DawnCache`, `DawnGraphiteCache`, `DawnWebGPUCache`,
    `ShaderCache`, `GrShaderCache`, `Crashpad`, `Singleton*`, `lockfile`), then renames it to `newDir`;
  - on an error removes the temporary folder, logs, and returns; the app then starts with a fresh
    folder and does not try again;
  - never changes or deletes `oldDir`;
  - returns `'copied' | 'exists' | 'no-old' | 'failed'` (for the log and tests).
- `migrate-profile.js` is added to `build.files`.

## Consequences

- Windows installs the renamed app beside the old FUXA app (different `appId`); the docs tell how to
  uninstall the old one. Going back to the old app still finds its untouched folders.
- Spec 025's protected names `"name": "fuxa"` in `app/electron/package.json` and the `setPath` pin are
  dropped from `client/test/brand.test.cjs`; the test checks the new `appId` and the migration call
  instead.
