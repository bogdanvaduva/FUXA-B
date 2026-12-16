# ADR-001 — Old docs addresses are served by a user-site redirect repository

Status: Accepted 2026-12-16 (project owner: "use … the github.io redirect repo").

## Context

GitHub redirects git and web requests for a renamed repository, but **not** its Pages site:
`bogdanvaduva.github.io/FUXA-B/…` returns 404 after the rename. Creating a new repository named
`FUXA-B` to serve redirects would end GitHub's redirect of the old repository name (clones, issues,
links to files).

## Decision

- Create the **user site** repository `bogdanvaduva/bogdanvaduva.github.io` (public, Pages from its
  default branch). A path that no project site claims (`/FUXA-B/…` after the rename) is served from it.
- It holds `FUXA-B/<page>/index.html` for every page of the site as built at the move, generated once by
  `tools/docs-redirects` from `mkdocs build` output. Each page redirects to the same path under
  `/bSCADA/`, keeping the query and the `#anchor` (script), with a `meta refresh` and a canonical link
  for clients without script.
- A root `404.html` redirects any other `/FUXA-B/…` path to `/bSCADA/…` the same way (pages added
  later, mistyped pages land on the new site's 404), and a root `index.html` sends the bare user site to
  `/bSCADA/`.
- The `Using-FUXA-B/` stub targets `Using-bSCADA/` directly (no chain through the new site's own
  redirect).
- The set of old addresses is fixed at the move: the generator is run once, not on every docs build.

## Consequences

- No credentials or new workflow in the bSCADA repository.
- `bogdanvaduva.github.io/` itself now shows something (a redirect to the docs) instead of 404.
- No repository named `FUXA-B` may be created later.
