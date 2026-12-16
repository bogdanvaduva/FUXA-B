# Plan 025 — The product is called bSCADA

PRD: [prd.md](prd.md). Status: Approved 2026-12-16 by the project owner, with ADR-001 to ADR-003.

## Approach

A text change, not a code change: every text that names **this product** to a person becomes bSCADA;
every name that something stored, deployed or integrated depends on stays as it is (ADR-001). The rule
"brand text vs technical name" is written down once (ADR-001, AGENTS.md, docs) and enforced by a
regression test, so that later work neither brings "FUXA-B" back nor renames a protected name.

Answers to the PRD's open questions (approved 2026-12-16):

1. The device types are **labelled** "bSCADA server" / "Remote bSCADA server"; the type values
   (`FuxaServer`, `FuxaRemote`) and the internal device's saved name `FUXA` stay (ADR-001).
2. The docs page `Using-FUXA-B.md` becomes `Using-bSCADA.md`; the old URL redirects to the new one,
   anchors included (ADR-002).
3. The desktop app keeps using the folders it used before; nothing is moved (ADR-003).

## Parts

| Part | What changes |
|---|---|
| Client texts | `index.html` (tab title, loading text), the product name in all 13 `assets/i18n/*.json` (sidenav, info, help, tutorial, server device property, SSO note, remote server texts), the info dialog credit to FUXA. Keys stay the same. |
| Client code | `// FUXA-B:` markers → `// bSCADA:`; the docs link in `setup.component.ts` points to the renamed page; SMTP test subject. Class, component, file and folder names stay. |
| Server | Log and error lines of `main.js`, `fuxa.js`, `gateway/index.js`, the plugins command help, `version.js` comments, the load-test report title (and its test). File names (`fuxa.js`) stay. |
| Desktop app | Window titles, error box titles, Help menu (bSCADA docs), `productName` and Linux `executableName`; `appId` and the data folders stay (ADR-003). Headless entry: log lines only, its data folder stays. |
| CI | Workflow titles and the desktop release artifact names (`bSCADA-windows-x64.exe`, ...). Docker image names stay (out of scope). The client and server npm names become `bscada` / `bscada-server` (ADR-001 amendment); the desktop one stays `fuxa`. |
| Docs | `mkdocs.yml` (site name, description, nav, footer credit), every page, README, CONTRIBUTING, AGENTS.md, CHANGELOG (Unreleased entry; history untouched). `Using-FUXA-B.md` → `Using-bSCADA.md` with a redirect (ADR-002). New section "Names that stay fuxa" in `Code-Architecture.md`. Specs of earlier work are history and keep their text. |
| Repository links | `github.com/bogdanvaduva/FUXA-B` and `bogdanvaduva.github.io/FUXA-B` stay (PRD FR-9). |
| Tests | `client/test/brand.test.cjs`: no "FUXA-B" outside the allowed places (CHANGELOG history, earlier specs, repository / site URLs), every language file's product titles say bSCADA, the protected names of ADR-001 are still present (a guard against a later blind search-and-replace). |

## Risks

- **A blind search-and-replace** would rename protected names (`fuxa_*` tables, `FUXA_*` variables,
  `fuxa_refresh` cookie, device type values, `fuxap` files). Edits are done per file on brand text only,
  and the regression test checks the protected names; the verify step diffs for them (AC-8).
- **Electron's profile folder** follows the product name; renaming it would lose the renderer's
  storage (session, editor preferences). ADR-003 pins it.
- **Windows installer**: the install folder name follows `productName`; keeping `appId` makes the new
  installer replace the old installation instead of installing a second app.
- **Upstream merges**: only comments and texts change in shared files; `en.json` and the other language
  files will conflict on the lines that name the product — acceptable, they are few.
- The docs redirect needs the `mkdocs-redirects` plugin in the docs workflow and locally (ADR-002).

## Tasks

Three tasks: TASK-001 client, server, desktop and CI texts with the regression test (then Build),
TASK-002 docs, page rename with redirect, AGENTS.md, TASK-003 verification. See tasks.md (Phase 4).

## ADRs

- [ADR-001](adr/ADR-001-brand-text-vs-technical-names.md) — Brand text changes, technical names stay
- [ADR-002](adr/ADR-002-docs-page-redirect.md) — Rename the docs page, redirect the old URL
- [ADR-003](adr/ADR-003-desktop-app-folders.md) — The desktop app keeps its folders and identity
