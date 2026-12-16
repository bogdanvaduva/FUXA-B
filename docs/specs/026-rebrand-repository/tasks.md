# Tasks 026 — Repository, docs site, Docker image and desktop identity

Status: Approved 2026-12-16 in advance by the project owner ("approve everything").

## TASK-001 — Desktop identity and one-time folder copy

- **Given** a computer with `<appData>/FUXA` and `<appData>/fuxa-app` **when** the renamed app starts
  the first time **then** `<appData>/bSCADA` and `<appData>/bscada-app` hold their content (without
  Chromium caches), the old folders are unchanged.
- **Given** the new folders exist **when** the app starts **then** nothing is copied.
- **Given** the copy fails **then** no `.migrating` folder is left and the app starts.
- Files: `app/electron/migrate-profile.js`, `main.js`, `package.json`, `package-lock.json`,
  `client/test/desktop-migrate.test.cjs`, `brand.test.cjs` (ADR-003 checks), docs (desktop section,
  Code-Architecture, CHANGELOG).
- Status: done (client tests 223/0; packaged-layout Electron: first start copied `FUXA` → `bSCADA` without caches and `fuxa-app` → `bscada-app`, old folders unchanged; second start copied nothing)

## TASK-002 — Docker image on GHCR

- **Given** a published release `vX.Y.Z` **when** the workflow runs **then** it pushes
  `ghcr.io/bogdanvaduva/bscada:X.Y.Z`, `:X.Y`, `:latest` for three platforms; by hand it pushes
  `:<tag>`.
- **Given** the workflows folder **then** no workflow pushes another image name or waits for `main`.
- **Given** the install docs **then** they use the bscada image and call the npm packages upstream.
- Status: committed (475fe063): workflow YAML parses (release + workflow_dispatch); the local image build stopped inside Docker Desktop (client build step hung, Docker unresponsive), so the image is checked on GHCR after the first run (TASK-005, AC-5)

## TASK-003 — Redirect pages generator

- **Given** a built site **when** the generator runs **then** every page has a stub under `FUXA-B/`
  redirecting to the same page (anchor kept) under `/bSCADA/`, `Using-FUXA-B/` goes to
  `Using-bSCADA/`, a 404 fallback and a root index exist.
- Files: `tools/docs-redirects/build.js`, `README.md` of the tool, `client/test/docs-redirects.test.cjs`.
- Status: done (tests 3/3, client 226/0; on the real site, `mkdocs build --strict` then the generator wrote 248 pages; the browser check is in TASK-005 once published)

## TASK-004 — Owner steps on GitHub (project owner)

1. Settings → General → Repository name: `bSCADA`.
2. New public repository `bogdanvaduva.github.io`, empty (no README).
3. Settings → Code security → Private vulnerability reporting: enable.
- Status: open

## TASK-005 — Switch the addresses, publish the redirect pages

- **Given** the rename is done **when** this task is done **then** every address of data-model §5 is
  the new one, the brand test rejects `FUXA-B` addresses, the client is rebuilt (Build commit),
  `origin` points to the new address, the redirect pages are pushed to `bogdanvaduva.github.io`.
- **Owner after the push:** Actions → Publish Docker image → Run workflow (tag `latest`); then Packages →
  `bscada` → Package settings → Change visibility → Public.
- Status: links switched and committed locally (7644263a, Build 1adf3022; client 227/0, built app checked in Chromium); push, remote, redirect repository and image run wait for TASK-004

## TASK-006 — Verify

Every AC of the PRD with evidence in `verify-report.md`; gate approved by the project owner.
- Status: open
