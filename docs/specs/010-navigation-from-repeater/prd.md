# PRD 010 — Layout navigation items from a Repeater data set

## Problem

Layout navigation items (`layout.navigation.items`) can only be the static list
edited in Layout → Navigation. A project that keeps its menu in a database
must duplicate it into the static list (and re-edit it there on every change),
or — as in spec 009's first build — create a dedicated menu view hosting a
Repeater, which is not the navigation side menu the user asked for.

## Requirements

- **FR-1 Configuration.** `NavigationSettings` gains an optional Repeater data
  set reference (`repeaterData`, the data set id) and an optional line id
  (`repeaterLine`). Unset (legacy projects) → behavior unchanged. When no line
  is chosen, the data set's first line is used, mirroring the Repeater control.
- **FR-2 Runtime load.** When the sidenav layout is applied and a data set is
  configured, the client fetches the line items through the established
  Repeater path (`RepeaterUtils.getItems`, DB lines run on the server from the
  saved project) and replaces the menu items with the mapped rows. A successful
  fetch replaces the items even when it returns zero rows.
- **FR-3 Row → item mapping.** Each row becomes a `NaviItem` with the same
  options as a static item: `id`, `text`, `view`, `link`, `icon`, `image`,
  `permission`, `permissionRoles`, `children`. Column names are matched
  case-insensitively (separators ignored) with documented aliases (e.g.
  `label`/`name` → `text`, `url` → `link`). Row order is preserved; the SQL
  `ORDER BY` remains the ordering mechanism.
- **FR-4 View resolution.** A `view` value that is `[link]` or `[alarms]`
  passes through; a value matching a view id passes through; a value matching
  a view **name** is replaced by that view's id (the sidenav/home path is
  id-oriented); anything else passes through unchanged (click no-ops, as an
  unknown fixed destination does today).
- **FR-5 Hierarchy.** A `parent` column referencing another row's `id` makes
  the row a child of that row (one child level, as rendered today). Rows whose
  parent is missing, self-referencing or part of a cycle become top-level;
  deeper descendants are promoted to children of their top-level ancestor.
  Hierarchy building never throws and never loops.
- **FR-6 Permissions.** DB items honor the same permission options as static
  items and are filtered client-side with `AuthService.checkPermission`
  (`enabled`), at both levels — the client equivalent of the server-side
  static filter (`_filterProjectPermission`).
- **FR-7 Fallback.** If the configured data set/line cannot be found, or the
  fetch fails, the static items remain in place (the configuration may keep a
  static list as fallback) and the error is logged. The menu never breaks.
- **FR-8 Editor.** Layout → Navigation offers a data set selector (None + the
  project's Repeater data sets) and, when a data set with lines is chosen, a
  line selector. The static item list stays editable as the fallback; a hint
  tells the user the runtime menu comes from the data set when one is chosen.

## Acceptance criteria

- **AC-1** Given `layout.navigation.repeaterData` set to a DB data set, **when**
  the home view loads, **then** the side menu shows one item per returned row
  with text/view from the row columns, and clicking an item opens its view.
- **AC-2** Given no data set configured, **then** the static items render
  exactly as before (legacy projects unchanged).
- **AC-3** Given rows with `icon`, `image`, `link` (`[link]` view), `[alarms]`,
  numeric `permission` and `permissionRoles`, **then** each item carries those
  options; items failing the current user's permission check are not shown.
- **AC-4** Given `parent` values forming children (and an orphan and a cycle),
  **then** children render under their parent in row order, the orphan and the
  cycle rows render top-level, and nothing hangs or throws.
- **AC-5** Given a configured data set that does not exist or a line whose SQL
  fails, **then** the static fallback items render and the error is logged.
- **AC-6** Given the editor, **when** a data set (and line) is chosen in Layout
  → Navigation and the project saved/reopened, **then** the choice round-trips.
- **AC-7** The running project is migrated from the spec-009 build: the menu
  table feeds `layout.navigation` directly, the static `Meniu` item and the
  `MenuEntry`/`MainMenu` views and the old data set are removed, verified in
  the browser against the running server.
- **AC-8** Client and server suites stay at baseline (client: only the known
  pre-existing failures); production `client/dist` rebuilt.
