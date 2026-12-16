# ADR-001 — Brand text changes, technical names stay

Status: Accepted 2026-12-16 (plan approved by the project owner).

## Context

"fuxa" occurs about 3,300 times in 529 files. About 60 files say "FUXA-B" as the product's name; the
rest are names that data, deployments, integrations or upstream merges depend on. Renaming those would
need migrations for every store and break scripts, reverse proxies, Node-RED flows and saved projects.

## Decision

**Changes to bSCADA** — any text whose job is to name this product to a person: page and window titles,
loading screen, menu and dialog titles, help texts, log lines, CLI help, docs, README, release artifact
names, code comments marking fork-specific code (`FUXA-B:` → `bSCADA:`), and the **labels** of the
device types "FUXA Server" / "FUXA Remote" ("bSCADA server", "Remote bSCADA server").

**Stays "fuxa"** — every technical name:

| Kind | Examples |
|---|---|
| Storage files | `project.fuxap.db`, `users.fuxap.db`, `alarms.fuxap.db`, `scheduler.db`, `.fuxap` project files |
| PostgreSQL | tables and channels `fuxa_ha_lease`, `fuxa_project`, `fuxa_presence`, `fuxa_nodes`, `fuxa_shard_*`, functions `fuxa_element_visibility` / `fuxa_element_visible`, role `fuxa_reader` |
| Configuration | environment variables `FUXA_*` (`FUXA_ROLE`, `FUXA_GATEWAY_*`, `FUXA_TEST_*`), Redis prefix default `fuxa`, settings keys |
| HTTP / sockets | cookies `fuxa_refresh`, `fuxa_oidc_state`; header `x-fuxa-unauthorized`; socket events; REST routes; group name `fuxa-admins` in examples |
| Project values | device types `FuxaServer`, `FuxaRemote`; the internal device's name `FUXA` (id `0`), tag addresses using it; `fuxaBundle` of plugin bundles |
| APIs | `window.fuxaScriptAPI`, Node-RED nodes `fuxa-*` and `node-red-contrib-fuxa`, `RED.settings.functionGlobalContext.fuxa` |
| Packages and images | npm names `fuxa`, `fuxa-server`; Docker image names; desktop `appId`; data folders `fuxa-app`, `fuxa-headless-data` |
| Code | file, folder, class and selector names (`fuxa.js`, `fuxa-view`, `FuxaViewComponent`, `app-fuxa-view`) |

Text naming **upstream FUXA** (credits, its wiki, compatibility) keeps saying FUXA.

## Consequences

No migration and no compatibility layer. Existing installations update without any action. The two
names coexist in the code (bSCADA in texts, fuxa in identifiers); the list above goes into AGENTS.md and
`docs/Code-Architecture.md`, and a regression test checks that the protected names are still present.
A deeper rename (environment variable aliases, package names) stays possible later as its own spec.
