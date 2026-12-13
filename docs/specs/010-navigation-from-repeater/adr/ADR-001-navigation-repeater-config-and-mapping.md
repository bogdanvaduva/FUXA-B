# ADR-001 — Navigation data set configuration and row mapping

Status: accepted (2026-12-13, user approved spec 010).

## Decision

- The data source is configured on the navigation settings themselves:
  `NavigationSettings.repeaterData` (Repeater data set id) and optional
  `repeaterLine` (line id; first line when unset). One optional field pair,
  unset = legacy static behavior — no mode enum, no per-item source flag.
- Rows map to `NaviItem` by normalized column name (lowercase, separators
  stripped) with aliases, so `label`, `LABEL`, `parent_id` etc. all work
  against SQL results of any casing. Canonical columns: `id`, `parent`,
  `text`, `view`, `link`, `icon`, `image`, `permission`, `permissionRoles`,
  `children`. Aliases are documented in `data-model.md`.
- `view` values naming a view by name are resolved to the view id at load
  (the sidenav/home path resolves by id; `getViewFromId`).
- Hierarchy is expressed by `parent` → parent row `id`. The template renders
  exactly two levels, so deeper rows are promoted to children of their
  top-level ancestor; orphans, self-parents and cycles become top-level.
  Building never throws on malformed rows (non-object rows are skipped).
- A nested `children` array column, when present, maps recursively (its rows'
  `parent` is ignored).

## Consequences

- The SQL query owns ordering (`ORDER BY`) and content; the mapper owns
  shape. Integrators keep one source of truth in the table.
- A successful fetch replaces the static items even with zero rows; the
  static list is only the error/missing-config fallback.
