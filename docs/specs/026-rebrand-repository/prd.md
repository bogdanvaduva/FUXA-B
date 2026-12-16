# PRD 026 — bSCADA gets its own repository, docs site, Docker image and desktop identity

Status: Approved 2026-12-16 by the project owner ("approved, use ghcr and the github.io redirect repo. approve
everything"). Follows spec 025 (`docs/specs/025-rebrand-bscada`), which renamed
everything people read but kept the addresses and the identities that existing users depend on.

## Problem

After spec 025 the product is called bSCADA, but:

- the GitHub repository and the docs site are still at `bogdanvaduva/FUXA-B` and
  `bogdanvaduva.github.io/FUXA-B`, so every link, clone command and Help menu entry carries the old name;
- the install docs tell people to run upstream's Docker image (`frangoteam/fuxa`) and upstream's npm
  package (`@frangoteam/fuxa`), which do **not** contain anything bSCADA adds (PostgreSQL project store,
  editing together, high availability, scaling, gateways, ...). There is no bSCADA image to run: the
  image workflows only produce a 7-day download, and the GHCR workflow never runs (it waits for a `main`
  branch) and is named `my-app`;
- the desktop app is still identified as FUXA by the operating system (application id, npm name, the
  `%APPDATA%\FUXA` / `fuxa` folder it keeps its settings and projects in).

## Users

- People who find, clone, link to or install bSCADA.
- Docker users who want the bSCADA features in a container.
- Desktop users, whose settings and projects must survive the change.
- Existing links in bookmarks, issues, posts and other sites.

## Functional requirements

### Repository and docs site

- **FR-1** The GitHub repository is named **bSCADA** (`bogdanvaduva/bSCADA`). Existing clones, remotes
  and links to the old repository address keep working (GitHub's redirect from the old name).
- **FR-2** The docs site is served at `bogdanvaduva.github.io/bSCADA/`.
- **FR-3** Every link to an old docs page (`bogdanvaduva.github.io/FUXA-B/<page>/`, with or without an
  anchor, including the older `Using-FUXA-B` page) lands on the same page and anchor of the new site.
- **FR-4** Every link the project itself gives (README, docs, CONTRIBUTING, SECURITY, CHANGELOG
  Unreleased, package metadata, the editor's and the desktop app's Help links, workflow badges) points to
  the new repository and site. Past CHANGELOG entries and closed specs keep their text.
- **FR-5** After the move, "FUXA-B" no longer appears as an address anywhere except in the redirects and
  in history (past CHANGELOG entries, closed specs); the brand check enforces it.

### Docker image

- **FR-6** A bSCADA Docker image is published to a public registry under the name **bscada**, for the
  same platforms the image is built for today, with a version tag (the release version) and `latest`.
- **FR-7** A release publishes the image automatically; publishing can also be started by hand. The
  workflows that publish nothing, or publish under a wrong name, are removed or fixed.
- **FR-8** The install docs (Docker, docker compose, base path, Node-RED example) use the bSCADA image.
  The volume paths inside the container stay as they are, so existing compose files and volumes keep
  working with the new image.
- **FR-9** The docs no longer tell people to install upstream's npm package as if it were bSCADA: they
  say bSCADA is installed from source, the desktop / headless builds or Docker, and mention the npm
  package only as upstream FUXA (or not at all).

### Desktop identity

- **FR-10** The desktop app is identified as bSCADA by the operating system: application id, npm name and
  the folder that holds its settings and projects.
- **FR-11** The first start of the renamed desktop app finds the settings, projects and data of the
  FUXA-identified app on that computer and carries them over, without the user doing anything. The old
  folder is left in place (not deleted), so going back to an older version still works.
- **FR-12** Installing the renamed desktop app on a computer with the old one is documented: whether
  both stay installed side by side, and how to remove the old one.

### Docs

- **FR-13** CHANGELOG (Unreleased), the install docs, Known limitations (the entry "Technical names
  still say fuxa" no longer says the addresses stay `FUXA-B`), Code-Architecture "Names that stay fuxa",
  CONTRIBUTING and the project notes are updated.

## Out of scope

- Technical names that installations, projects and integrations depend on (`FUXA_*` variables,
  `fuxa_*` tables and channels, `.fuxap` files, cookies, headers, device types `FuxaServer` /
  `FuxaRemote` and the built-in device `FUXA`, `fuxaScriptAPI`, Node-RED node types, the paths inside the
  Docker image). Spec 025 ADR-001 keeps them; renaming them would break existing installations and every
  upstream merge.
- Publishing bSCADA to npm.
- Deleting or rewriting old releases, tags and the git history.

## Acceptance criteria

- **AC-1** The repository is reachable at `github.com/bogdanvaduva/bSCADA`; `git fetch` from a clone
  whose remote is the old address still works. (FR-1)
- **AC-2** `bogdanvaduva.github.io/bSCADA/` serves the docs; the old address of a page, with an anchor,
  lands on the same page and anchor of the new site, checked in a browser for the home page, a deep page
  and `Using-FUXA-B`. (FR-2, FR-3)
- **AC-3** The brand check fails on "FUXA-B" in an address outside the allowed places, and passes on
  the repository. (FR-4, FR-5)
- **AC-4** The editor's and the desktop app's Help links open the new site. (FR-4)
- **AC-5** The image `bscada:<version>` and `bscada:latest` can be pulled from the registry and start a
  working server; an existing compose file with only the image name changed starts with its volumes'
  data. (FR-6, FR-8)
- **AC-6** The publishing workflow runs on a release and by hand; no workflow publishes under another
  name or waits for a branch that does not exist. (FR-7)
- **AC-7** On a computer whose old desktop app has settings and a project, the first start of the
  renamed app shows them; the old folder is still there afterwards; a second start does not copy again
  over newer data. (FR-10, FR-11)
- **AC-8** The docs list how to install, upgrade and remove, and name no upstream package or image as
  bSCADA. (FR-8, FR-9, FR-12, FR-13)
- **AC-9** Client and server test suites pass at their baselines. (all)

## Steps only the project owner can do

Renaming the GitHub repository, enabling GitHub Pages on the new address and anything set up for the
old docs address, creating the registry account or token, and turning on private vulnerability
reporting (Settings → Code security) for `SECURITY.md`'s link are done by the project owner in GitHub;
the tasks will say exactly when and what.
