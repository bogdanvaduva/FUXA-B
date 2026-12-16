# PRD 025 — The product is called bSCADA

Status: Done (verification approved 2026-12-16, closed). Approved 2026-12-16 by the project owner ("approved with your two suggestions, doc page
Using-FUXA-B should change to Using-bSCADA"). Scope chosen by the project owner: **brand only** (names
people see), the GitHub repository and the docs site URL are **not** moved yet.

## Problem

The fork has grown far beyond upstream FUXA (project store in PostgreSQL, live editing together, high
availability, horizontal scaling, gateways, SSO, ...) but it is still called "FUXA-B", and in some places
plain "FUXA". Users cannot tell it apart from upstream, and the name says nothing about what it is. The
product is to be called **bSCADA**.

The name is also part of many technical names (storage files, database tables, environment variables,
cookies, device types saved in projects, code names shared with upstream). Changing those would break
existing installations, projects, deployments and scripts, and make every upstream merge conflict. They
are out of scope.

## Users

- Operators and engineers who see the name in the browser, the desktop app and the docs.
- Administrators who read server logs, install packages and follow the docs.
- Existing installations, which must keep working after an update without any action.

## Functional requirements

- **FR-1** Everywhere the product shows its own name to a person, it says **bSCADA**: browser tab
  title, loading screen, side menu title, info / about dialog, help and tutorial titles, other texts of
  the editor and the runtime that name the product, in every language file that names it.
- **FR-2** The desktop app shows bSCADA in its windows (loading, project selection, settings), its
  product name and its Help menu link.
- **FR-3** Server and gateway log lines and command-line help that name the product say bSCADA (start,
  stop, version, init time, errors, plugins command, load-test report title).
- **FR-4** The docs site is titled "bSCADA Documentation"; every docs page, the README, CONTRIBUTING and
  the CHANGELOG call the product bSCADA. The CHANGELOG keeps past entries as written and records the
  rename under Unreleased.
- **FR-5** Upstream FUXA stays credited: the README, the docs footer and the info dialog say bSCADA is
  based on FUXA (frangoteam), and the MIT license and its copyright notice are kept unchanged.
- **FR-6** Where a text names **upstream FUXA** (the project this is based on, its wiki, its Docker
  image, its Node-RED package, compatibility with FUXA servers), it keeps saying FUXA.
- **FR-7** Nothing that an existing installation, project, deployment or integration depends on changes:
  data and settings file names, database tables, columns and notification channels, environment
  variables, cookies, HTTP headers, socket events, REST routes, device types and other values saved in
  projects, the scripting API names, the Node-RED nodes, the desktop app's npm package name, the
  project file extension. (The client and server npm package names only label the apps and are renamed
  `bscada` / `bscada-server`: ADR-001 amendment.) An installation updated to the new version starts with its data, settings, users, sessions
  and projects as before.
- **FR-8** The desktop app updated to the new version finds the settings and projects it used before
  the rename.
- **FR-9** Links to the GitHub repository and the docs site stay as they are (bogdanvaduva/FUXA-B) until
  the repository itself is renamed; existing links to docs pages keep working.
- **FR-10** Comments that mark fork-specific code ("FUXA-B: ...") are renamed to "bSCADA: ..." so the
  marker stays searchable with one name.
- **FR-11** The project notes for contributors and agents (AGENTS.md) and the docs say which names
  deliberately stay "fuxa" and why, so that no one renames them later by mistake.

## Out of scope

- Renaming the GitHub repository, the docs site URL, the desktop npm package, the Docker image name of
  published images.
- Any technical name listed in FR-7, and code names (components, classes, folders) shared with upstream.
- A new logo or visual identity (can follow as its own spec; the current icons stay).
- Migrations: none are needed, because nothing stored is renamed.

## Acceptance criteria

- **AC-1** A search of the sources, docs and language files (excluding the CHANGELOG history, the specs
  of earlier work and the links of FR-9) finds no "FUXA-B" left. (FR-1, FR-3, FR-4, FR-10)
- **AC-2** In the built app the browser tab, loading screen, side menu, info dialog, help and tutorial
  titles show bSCADA; the info dialog credits FUXA. (FR-1, FR-5)
- **AC-3** The server log at start shows "bSCADA V.<version>" and "bSCADA init in ...". (FR-3)
- **AC-4** The desktop app windows and product name show bSCADA, and an existing desktop settings /
  projects folder is still used after the update. (FR-2, FR-8)
- **AC-5** The built docs site is titled "bSCADA Documentation", its footer credits FUXA, and every old
  page URL still opens a page. (FR-4, FR-5, FR-9)
- **AC-6** The server test suite and the client tests pass with the same numbers as before the rename
  (server 2129 passing / 2 pending with PostgreSQL and Redis; client 213 passing), with only the tests
  that check a product text updated. (FR-7)
- **AC-7** A server started on data from the previous version (SQLite store and PostgreSQL store) opens
  the same project, users and settings, and an existing signed-in session stays valid. (FR-7)
- **AC-8** A diff of the change shows no renamed storage file, table, column, channel, environment
  variable, cookie, header, socket event, route, device type, script API name or package name (except the client and server npm names, ADR-001 amendment). (FR-7)
- **AC-9** AGENTS.md and the docs list the names that stay "fuxa". (FR-11)

## Decisions on the open questions (2026-12-16)

1. The device types are **labelled** "bSCADA server" / "Remote bSCADA server"; the type values saved in
   projects stay.
2. The docs page `Using-FUXA-B.md` is renamed `Using-bSCADA.md`; the old URL keeps working (FR-9).
3. The desktop app keeps using its old settings and profile folders; nothing is moved.
