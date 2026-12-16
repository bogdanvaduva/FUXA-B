# Data model 025 — The product is called bSCADA

**No change to the data model.** No file, table, column, channel, key, cookie or stored value is
renamed, and no migration is needed (PRD FR-7, ADR-001).

This page lists the stored and wire names that contain "fuxa" and **must stay** as they are, so that
later work does not rename them by mistake. The regression test checks a sample of them
(design §8.3).

| Area | Name | Where it lives |
|---|---|---|
| Project store (SQLite) | `_db/project.fuxap.db`, backups `project.fuxap.backup-<time>.db` | `runtime/project/prjstorage.js`, `project-name.js` |
| Other stores (SQLite) | `users.fuxap.db`, `alarms.fuxap.db` | `runtime/users`, `runtime/alarms` |
| Project files | `.fuxap` extension, `project.demo.fuxap` | client save / load |
| PostgreSQL | `fuxa_ha_lease`, `fuxa_nodes`, `fuxa_shard_lease`, `fuxa_shard_assignment` | `runtime/ha`, `runtime/scale` |
| PostgreSQL NOTIFY | `fuxa_project`, `fuxa_presence` | `runtime/project/storage/postgres` |
| PostgreSQL functions / role | `fuxa_element_visibility`, `fuxa_element_visible`, `fuxa_reader` | visibility rules, Repeater reader login |
| Redis | key prefix default `fuxa` | `runtime/scale`, `_helpers/scale-settings.ts` |
| Environment | `FUXA_ROLE`, `FUXA_GATEWAY_SERVER`, `FUXA_GATEWAY_PLUGINS`, `FUXA_TEST_PG`, `FUXA_TEST_REDIS`, `FUXA_SCREENSHOT_DIR` | `server/gateway`, tests, tools |
| HTTP | cookies `fuxa_refresh`, `fuxa_oidc_state`; header `x-fuxa-unauthorized` | `api/auth`, `runtime/devices/tag-permission.js`, client interceptor |
| Project values | device types `FuxaServer`, `FuxaRemote`; internal device id `0` named `FUXA` (tag addresses) | `_models/device.ts`, `runtime/devices` |
| Plugin bundles | `fuxaBundle` (platform, arch, Node ABI) | `runtime/plugins` |
| Scripting | `window.fuxaScriptAPI` | `_services/script.service.ts` |
| Node-RED | node types `fuxa-*`, package `node-red-contrib-fuxa`, `functionGlobalContext.fuxa` | `node-red/`, `server/integrations/node-red` |
| Packages | npm `fuxa` of the desktop app (profile folder, ADR-003); Docker image names. The client and server packages are renamed `bscada` / `bscada-server` (ADR-001 amendment) | `package.json` files, workflows |
| Desktop | `appId` `com.frangoteam.fuxa`; folders `<appData>/fuxa-app`, profile `<appData>/FUXA` (pinned, ADR-003); headless `~/fuxa-headless-data` | `app/electron`, `app/headless` |
| Code | `fuxa.js`, `fuxa-view/`, `FuxaViewComponent`, `app-fuxa-view`, `isFuxaServer`, ... | server and client |
| Links | `github.com/bogdanvaduva/FUXA-B`, `bogdanvaduva.github.io/FUXA-B/` (until the repository is renamed) | docs, client, package.json |
