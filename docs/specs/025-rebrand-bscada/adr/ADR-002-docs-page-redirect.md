# ADR-002 — Rename the docs page, redirect the old URL

Status: Accepted 2026-12-16 (plan approved by the project owner).

## Context

The project owner asked for `Using-FUXA-B.md` to become `Using-bSCADA.md`. The PRD (FR-9, AC-5) requires
old page URLs to keep working: the page is linked from the editor (Setup → docs), from other docs pages
with anchors (`#first-sign-in`, `#moving-dialogs`) and possibly from outside. Options: a hand-written stub
page at the old path (shows in search, mkdocs warns that it is not in the nav, anchors need custom
script), or the `mkdocs-redirects` plugin (maintained by the MkDocs organisation).

## Decision

Use `mkdocs-redirects` with `redirect_maps: { Using-FUXA-B.md: Using-bSCADA.md }`. Its generated page
forwards with the URL fragment, so anchored links land on the same section. The docs workflow installs
it (`pip install mkdocs-redirects`), and CONTRIBUTING lists it for local docs builds. All links inside the
repository point to the new page.

## Consequences

One more docs build dependency. The old URL answers with a small redirect page instead of the content.
Future page renames use the same map.
