# PRD 015 — The server filters the rows of the DB-fed navigation

## Problem

The layout side menu can be fed from a Repeater data line (spec 010). The client hides the
items the signed-in user may not open (their `permission` / `permissionRoles` columns), but
`GET /api/daq/sql/repeater` returns every row of the line to any user who may read the line
(spec 014). The hidden items stay readable through the API (documented known limitation).

## Requirements

- **FR‑1 Server filter.** When the requested DB line is the line of the layout navigation
  (`layout.navigation.repeaterData`, and `repeaterLine` or else the first line of the data set,
  as the client chooses it), the server answers only the rows the requester may open, with the
  same permission check as the static navigation items.
- **FR‑2 Same columns as the client.** The permission columns are read like the client does:
  names compared in lower case without separators, aliases `permission`/`perm`/`access`/`bitmask`
  (groups) and `permissionRoles`/`roles`/`role` (roles: object, JSON text, array or
  comma-separated list).
- **FR‑3 Children.** A row whose ancestor (column `parent`/`parentId`/`parentItem`) is dropped is
  dropped too; nested `children`/`submenu`/`items` arrays are filtered the same way.
- **FR‑4 Other lines unchanged.** Lines that don't feed the navigation answer all their rows, as
  before; the line permission of spec 014 still applies first.
- **FR‑5 Docs.** HowTo‑Repeater, known limitations, CHANGELOG.

## Acceptance criteria

- **AC‑1** Given the navigation line with a row needing a group the requester lacks, **when** the requester
  calls `/api/daq/sql/repeater`, **then** that row is not in the answer; with the group it is.
- **AC‑2** Given rows with the client's column aliases and role forms, **then** the server keeps
  and drops the same rows as the client filter.
- **AC‑3** Given a dropped parent, **then** its descendants (parent column, nested children) are
  dropped; cycles and orphans don't break the filter.
- **AC‑4** Given a line that is not the navigation line, **then** every row is answered.
- **AC‑5** Full server suite green.
