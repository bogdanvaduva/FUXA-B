# Tasks 025

Design: [design.md](design.md) (approved 2026-12-16). Status: **done, verification approved 2026-12-16 (closed)**.

| Task | Status | Commit |
|---|---|---|
| TASK-001 | Done | `24d93485`, Build `f7b18bbc` |
| TASK-002 | Done | `c75b2589`; `mkdocs build --strict` clean (two older link warnings fixed), redirect keeps the anchor; SECURITY.md left as is (upstream policy and address) |
| TASK-003 | Done, gate approved 2026-12-16 | [verify-report.md](verify-report.md) |

Order: TASK-001 → TASK-002 → TASK-003, one at a time (AGENTS.md). Rule for every edit: design §1, one
occurrence at a time, no repository-wide replace; the names of [data-model.md](data-model.md) are never
touched.

## TASK-001 Product texts in the code, device labels, desktop folder, regression test (FR-1 … FR-3, FR-5 … FR-8, FR-10; AC-2, AC-3, AC-4, AC-6, AC-8)

Design §2–§6 and §8: client texts and the 13 language files, `dlg.info-based-on` in the info dialog,
`deviceTypeLabel` in `_models/device.ts` and the two templates (type dropdown, device table), `FUXA-B:` code markers, server log and
error texts (and `loadtest.test.js`), `openapi.yaml`, Node-RED node categories and help texts (both
copies), desktop app (`package.json`, `main.js` `userData` pin, the three HTML windows), headless log
lines, `tools/` texts, CI workflow names and release artifact names, `docs.yml` redirects plugin
install. New `client/test/brand.test.cjs` with checks 1 (code part: sources outside `docs/`, README,
CHANGELOG, mkdocs), 2, 3, 4, 5. Then `npm run build`, check in Chromium, Build commit.

- **Given** the sources outside the docs, **when** `brand.test.cjs` searches them, **then** no "FUXA-B"
  is found except the repository / site links (AC-1, code part).
- **Given** every language file, **then** `sidenav.title` and `dlg.info-title` are `bSCADA` and the help,
  tutorial and server property titles name bSCADA, not FUXA (AC-2).
- **Given** the built app in Chromium, **when** it loads and the info dialog opens, **then** the tab
  title, loading text, side menu title and dialog title say bSCADA and the dialog says "Based on FUXA by
  frangoteam" (AC-2).
- **Given** a device of type `FuxaServer` / `FuxaRemote`, **when** the device table and the type dropdown
  are shown, **then** they read "bSCADA server" / "Remote bSCADA server" and the stored
  type is unchanged (FR-1, FR-7).
- **Given** the server starts, **then** its log shows `bSCADA V.<version>` and `bSCADA init in` (AC-3).
- **Given** `app/electron/main.js`, **then** `userData` is set to `<appData>/FUXA` (packaged) or
  `<appData>/fuxa` (unpackaged) before the app is ready; `appId` is unchanged (AC-4).
- **Given** the protected names of design §8.3, **then** each is still in its file (AC-8).
- **Given** the server suite (with PostgreSQL and Redis) and the client tests, **then** 2129 passing /
  2 pending / 0 failing and 213 + the new brand tests passing / 0 failing (AC-6).

Commits: `feat(brand): ...` (code and test), then `Build`.

## TASK-002 Docs, page rename with redirect, contributor notes (FR-4, FR-5, FR-9, FR-11; AC-1, AC-5, AC-9)

Design §7: `mkdocs.yml` (site name, description, nav labels, footer credit, `plugins` with `search` and
`redirects`), `git mv docs/Using-FUXA-B.md docs/Using-bSCADA.md` and every link to it, every docs page,
README, CONTRIBUTING (docs build dependencies), `Code-Architecture.md` section "Names that stay fuxa",
Known limitations entry in `docs/index.md`, CHANGELOG Unreleased entry, AGENTS.md Project Notes. Extend
`brand.test.cjs` check 1 to the whole repository with the history exceptions of design §8.1.

- **Given** the whole repository, **when** `brand.test.cjs` runs, **then** "FUXA-B" is found only in the
  CHANGELOG history, specs 001–024, the repository / site links and the redirect key (AC-1).
- **Given** `mkdocs build --strict`, **then** the site builds without warnings, is titled "bSCADA
  Documentation" and its footer credits FUXA (AC-5).
- **Given** the built site, **when** `Using-FUXA-B/#moving-dialogs` is opened, **then** the browser lands
  on `Using-bSCADA/#moving-dialogs`; every other old page URL still opens its page (AC-5).
- **Given** AGENTS.md and `docs/Code-Architecture.md`, **then** both list the names that stay "fuxa" and
  point to data-model.md (AC-9).

Commit: `docs: ...`.

## TASK-003 Verify (AC-1 … AC-9)

- Start the built server on a copy of existing SQLite data (`_appdata`, `_db`) and against the test
  PostgreSQL store: same project, users and settings; a token issued before the update still works
  (AC-7).
- Diff of TASK-001 and TASK-002 checked for protected names (AC-8).
- Desktop: `electron .` start prints / uses the old `userData` folder (AC-4; a packaged build if one can
  be made, otherwise noted).
- Write `verify-report.md` with the evidence for every AC; update the statuses here, in the PRD and the
  CHANGELOG / AGENTS notes if anything changed. Gate: human approval.

Commit: `docs: verify report (spec 025)`.
