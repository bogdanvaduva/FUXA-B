# Design 025 — The product is called bSCADA

PRD: [prd.md](prd.md) · Plan: [plan.md](plan.md) · Data model: [data-model.md](data-model.md) · Status: Approved 2026-12-16 by the project owner.

## 1. The rule for each occurrence

Every "FUXA" in a file is decided on its own (no repository-wide search-and-replace):

| The text ... | Becomes | Example |
|---|---|---|
| names **this product** to a person (UI, logs, CLI, docs, release names) | **bSCADA** | `FUXA-B V.1.3.0`, "Another FUXA server", `<title>FUXA</title>` |
| marks fork-specific code | `bSCADA:` | `// FUXA-B: URL query params of the view` |
| names **upstream FUXA** (credit, its wiki, its repos, its Docker image) | stays **FUXA** | "based on FUXA by frangoteam", `frangoteam/FUXA`, `FUXA-SVG-Widgets` |
| is a **technical name** (data-model.md, ADR-001) | stays as written | `FUXA_ROLE`, `fuxa_refresh`, device name `FUXA`, `fuxa-view` |
| is a link to the repository or the docs site | stays (PRD FR-9) | `github.com/bogdanvaduva/FUXA-B`, `bogdanvaduva.github.io/FUXA-B/` |
| is history (CHANGELOG entries before Unreleased, specs 001–024) | stays | |
| is a plain code comment saying "FUXA" about the code base | stays (merge noise) | `// System Tag used in FUXA Server` |

Spelling: **bSCADA** (lower-case b) everywhere, also at the start of a sentence. In identifiers that
must be lower case (Linux executable, artifact file names) **bscada** / **bSCADA-** as shown below.

## 2. Client

### 2.1 Texts

| File | Change |
|---|---|
| `src/index.html` | `<title>bSCADA</title>`; loading text `bSCADA. Loading...` |
| `src/assets/i18n/en.json` | `header.help` "bSCADA Help", `sidenav.title` "bSCADA", `tutorial.title` "bSCADA Tutorial", `dlg.info-title` "bSCADA", `device.property-server` "bSCADA Server Property", `dlg.app-settings-sso-note` (FUXA-B → bSCADA); product mentions in `repeater.config-line-url-server-hint`, `device.property-gateway-tooltip`, `device.property-fuxaremote-address` / `-info`, `device.fuxaremote-browse-title`, `dlg.app-settings-prjstorage-note` / `-reader` / `-reader-note`, `dlg.app-settings-sso-mapping`, `ar.markers-notice-message`, `setup.desc-node-red` ("bSCADA nodes"). New key `dlg.info-based-on`: "Based on FUXA by frangoteam". |
| the other 12 `i18n/*.json` | Same keys where they exist: the product word in `header.help`, `sidenav.title`, `tutorial.title`, `dlg.info-title`, `device.property-server`, `ar.markers-notice-message` (rest of each translation unchanged). Missing new keys fall back to English as today. |
| `header/info.dialog.html` | Under the title, a small line `{{'dlg.info-based-on' \| translate}}` (FR-5). |
| `home/userinfo.dialog.html` | "bSCADA, based on FUXA by **frango**team" |
| `ar/ar-view/ar-view.component.html` | "bSCADA AR" |
| `reports/report-editor/report-editor.component.ts` | PDF header `bSCADA (based on FUXA by frangoteam)` |
| `maps/maps-view/maps-view.component.ts` | Tile attribution `&copy; bSCADA` |
| `editor/app-settings/app-settings.component.ts` | SMTP test subject `bSCADA` |
| `_helpers/server-settings.ts` | Message `"IdP group = bSCADA group"` |
| `app.component.ts`, `_services/project.service.ts`, `fuxa-view/fuxa-view.component.ts` | Console messages `bSCADA ...` |
| `editor/setup/setup.component.ts` | Docs link `https://bogdanvaduva.github.io/FUXA-B/` stays (site URL); no change. |
| `package.json` | Name `bscada`, author Bogdan Vaduva (ADR-001 amendment). |
| 10 files with `// FUXA-B:` / `/** FUXA-B:` markers (list in plan) | `bSCADA:` |

### 2.2 Device type labels

The device type dropdown, the device list and the device map show the stored type value
(`{{ type.value }}`, `{{element.type}}`). A display mapping is added to `_models/device.ts`:

```ts
/** Labels shown for device types whose stored value names the product (spec 025, ADR-001) */
export const DEVICE_TYPE_LABELS: { [type: string]: string } = {
    FuxaServer: 'bSCADA server',
    FuxaRemote: 'Remote bSCADA server'
};
export function deviceTypeLabel(type: string): string {
    return DEVICE_TYPE_LABELS[type] || type;
}
```

Used in `device-property.component.html` (option text, `[value]` unchanged) and `device-map.component.html`
(cell text of the table view). Sorting and filtering keep using the stored value. (Implementation note:
the `type` column of `device-list.component.html` shows the **tag** type, not the device type, so it is
not changed.) The internal device's **name** (`FUXA Server` as the server creates it, `FUXA` in the
client's `FuxaServer.name`; saved in projects and used in tag addresses) stays; it is listed in the docs'
Known limitations.

## 3. Server

| File | Change |
|---|---|
| `main.js` | `bSCADA V.<version>` (warn and info), `bSCADA init in <ms>ms.`, `bSCADA requires node.js ...`, `bSCADA has not been built ...` |
| `fuxa.js` | `bSCADA started!`, `bSCADA stopped!` (file name stays) |
| `gateway/index.js` | `bSCADA gateway '<id>' -> <url>` |
| `runtime/plugins/cli.js`, `install-errors.js` | Help and comments: bSCADA |
| `version.js` | Comments |
| `api/auth/oidc/config.js`, `mapper.js` | Messages "is not a bSCADA group / role / username", "no bSCADA user"; comments may stay |
| `api/auth/oidc/index.js` | "Return to bSCADA" |
| `api/index.js` | "would stop bSCADA from starting" |
| `api/proxies.js` | "is reserved by bSCADA" |
| `docs/openapi.yaml` | `title: bSCADA API`, description "the bSCADA server" |
| `test/scale/loadtest.test.js` | Expects `# bSCADA load test` |

Tests that match the changed messages are updated with them; no test asserts the other ones today.

## 4. Node-RED nodes

`node-red/node-red-contrib-fuxa/nodes/*.html` and its copy under `server/integrations/node-red/`:
palette `category: 'bSCADA'` and help texts ("in bSCADA", "bSCADA device", ...). Node type names
(`fuxa-*`), the package name and `functionGlobalContext.fuxa` stay; flows store the type, not the
category, so saved flows are unaffected.

## 5. Desktop and headless apps

`app/electron/package.json`: `build.productName` "bSCADA", `build.linux.executableName` "bscada",
`description` names bSCADA (based on FUXA). `name`, `appId`, icons stay.

`app/electron/main.js`, before anything waits for `app.whenReady()` (top level, after the `require`s):

```js
// spec 025 ADR-003: keep the profile folder the app used while it was called FUXA
// (packaged: productName "FUXA"; started with `electron .`: package name "fuxa")
app.setPath('userData', path.join(app.getPath('appData'), app.isPackaged ? 'FUXA' : 'fuxa'));
```

`configDir` (`<appData>/fuxa-app`) and the default new project folder name `FUXA-Project` stay. Error
boxes `bSCADA Error`, project filter name `bSCADA Project`, "valid bSCADA project", Help menu
`bSCADA Documentation` → `https://bogdanvaduva.github.io/FUXA-B/`, comments. `loading.html`,
`project-selection.html`, `settings.html`: titles and headings bSCADA.

`app/headless/headless-entry.js`: log lines "bSCADA headless ...", "bSCADA server"; `fuxa-headless-data`
stays.

## 6. CI

`electron_latest.yml`: workflow name `Build bSCADA Electron App (Latest)`, artifacts
`bSCADA-windows-x64.exe`, `bSCADA-linux-x64.AppImage`, `bSCADA-linux-arm64.AppImage`,
`bSCADA-macos-x64.dmg`, `bSCADA-macos-arm64.dmg`, upload name `bSCADA-<os>-<arch>`.
`headless_packaging.yml`: name `Build bSCADA Headless (Latest)`, artifacts `bSCADA-headless-<os>-<arch>`
(the `fuxa-headless-*` intermediate files from the packager stay). Docker workflows unchanged.
`docs.yml`: `pip install mkdocs-redirects` (ADR-002).

## 7. Docs

- `mkdocs.yml`: `site_name: bSCADA Documentation`; `site_description` starts "bSCADA is ..., based on
  FUXA"; nav `Using the SCADA features: Using-bSCADA.md`, `Remote bSCADA servers: HowTo-Remote-FUXA.md`
  (file name stays: not asked, URL kept); footer `bSCADA — based on FUXA by frangoteam` (link to the
  repository stays); `site_url`, `repo` links stay; new
  ```yaml
  plugins:
    - search
    - redirects:
        redirect_maps:
          Using-FUXA-B.md: Using-bSCADA.md
  ```
  (`search` must be listed explicitly once `plugins` is set, otherwise the site loses its search.)
- `git mv docs/Using-FUXA-B.md docs/Using-bSCADA.md`; links in `Getting-Started.md`, `index.md` and
  any other page go to the new name.
- Every page, `README.md`, `CONTRIBUTING.md`: rule of §1. README opens with "bSCADA — based on FUXA";
  the "fork of FUXA" wording stays as the credit. CONTRIBUTING: local docs build needs
  `pip install mkdocs-material mkdocs-redirects`.
- `docs/Code-Architecture.md`: new section **Names that stay "fuxa"** (the table of data-model.md, short).
- `docs/index.md` Known limitations: new entry "Technical names still say fuxa" (internal device named
  `FUXA`, `FUXA_*` variables, file and table names, Node-RED node types; by design, see the page).
- `CHANGELOG.md`: Unreleased entry "Renamed to bSCADA"; earlier entries unchanged.
- `AGENTS.md`: Project Notes start "bSCADA (formerly FUXA-B) is a fork of FUXA"; a line on the brand
  rule and the names that stay; the memory notes are not changed.
- `tools/chirpstack-bridge` (README, index.js, package.json description), `tools/loadtest/index.js`
  (comments, report title `# bSCADA load test`): bSCADA.

## 8. Regression test `client/test/brand.test.cjs`

Uses `git ls-files` (run from the repository root) to list tracked text files, skipping `client/dist`,
`server/dist`, `node_modules`, images and binary extensions.

1. **No "FUXA-B" left.** Each match is allowed only if: the file is `CHANGELOG.md` (history), under
   `docs/specs/` but not `025-rebrand-bscada` (history), or the match is part of
   `github.com/bogdanvaduva/FUXA-B`, `bogdanvaduva.github.io/FUXA-B` or the redirect key
   `Using-FUXA-B.md` in `mkdocs.yml`; the spec 025 artifacts and this test are allowed too. The failure
   lists `file:line`. (AC-1)
2. **Language files.** In every `src/assets/i18n/*.json`, `sidenav.title` and `dlg.info-title` equal
   `bSCADA`; `header.help`, `tutorial.title`, `device.property-server`, when present, contain `bSCADA`
   and not `FUXA`. `en.json` has `dlg.info-based-on` naming FUXA. (AC-2)
3. **Protected names present** (guard against a blind replace, AC-8): each token is still found in its
   file:

   | Token | File |
   |---|---|
   | `fuxa_refresh` | `server/api/auth/index.js` |
   | `fuxa_oidc_state` | `server/api/auth/oidc/index.js` |
   | `x-fuxa-unauthorized` | `server/runtime/devices/tag-permission.js`, `client/src/app/_helpers/tag-unauthorized-interceptor.ts` |
   | `FUXA_ROLE` | `server/gateway/settings.js` |
   | `fuxa_ha_lease` | `server/runtime/ha/pg-lease.js` |
   | `fuxa_presence` | `server/runtime/project/storage/postgres/index.js` |
   | `project.fuxap.db` | `server/runtime/project/prjstorage.js` |
   | `fuxa_element_visibility` | `server/runtime/project/visibility-rules.js` |
   | `fuxaScriptAPI` | `client/src/app/_services/script.service.ts` |
   | `FuxaServer = 'FuxaServer'`, `FuxaRemote = 'FuxaRemote'`, `name: 'FUXA'` | `client/src/app/_models/device.ts` |
   | `"name": "fuxa"` | `app/electron/package.json` |
   | `"appId": "com.frangoteam.fuxa"` | `app/electron/package.json` |
4. **Device type labels.** `deviceTypeLabel` (loaded with `ts.transpileModule` like the other client
   tests) returns the bSCADA labels for `FuxaServer` / `FuxaRemote` and the type itself otherwise; the
   two templates call it. (FR-1)
5. **Desktop profile folder.** `app/electron/main.js` contains the `setPath('userData'` line with
   `'FUXA'` / `'fuxa'` before the first `whenReady`. (AC-4, static check)

## 9. Verification (TASK-003)

- Server suite with `FUXA_TEST_PG` and `FUXA_TEST_REDIS`: 2129 passing, 2 pending; client
  `node --test test/*.test.cjs`: 213 + the new brand tests, 0 failing (AC-6).
- Start the built server on a copy of an existing `_appdata` / `_db` (SQLite) and against the test
  PostgreSQL store: log shows `bSCADA V.`, the project, users and an existing token still work (AC-3, AC-7).
- Chromium (Playwright) on the built app: tab title, loading text, side menu, info dialog with the
  FUXA credit, help / tutorial titles, device type labels (AC-2).
- `mkdocs build --strict`; the built `Using-FUXA-B/index.html` redirects to `Using-bSCADA/` keeping
  `#moving-dialogs`; site title and footer (AC-5).
- `git diff --stat` / grep of the change for any protected name (AC-8).
- Desktop app: the `userData` path printed by a packaged or `electron .` start is the old folder
  (AC-4); if no desktop build can be run, the static test plus a run with `electron .` is the evidence.
