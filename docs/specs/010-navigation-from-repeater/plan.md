# Plan 010 — Navigation items from a Repeater data set

## Scope

Client-only feature. The data fetch reuses the existing Repeater machinery
(`RepeaterUtils.getItems` + `GET /api/daq/sql/repeater`); no server change.
The 009 `@field` resolution stays as-is (independent feature).

## Changes

| Area | Change |
|---|---|
| `client/src/app/_models/hmi.ts` | `NavigationSettings.repeaterData?: string`, `repeaterLine?: string` |
| `client/src/app/sidenav/sidenav.component.ts` | Inject `AuthService`; after the static layout processing in `setLayout`, when `repeaterData` is set, resolve the data set/line via `ProjectService`, fetch with `RepeaterUtils.getItems`, map rows with a pure static helper `mapRepeaterRowsToNavItems(rows, views)`, filter by permission, replace `layout.navigation.items`, re-run translation/id assignment, `detectChanges`. Fetch error/missing data set → keep static items, `console.error`. |
| `client/src/app/editor/layout-property/` | Data-set selector (+ line selector when applicable) in the Navigation tab, bound to `data.layout.navigation.repeaterData/repeaterLine`; hint text; the data sets come from `projectService.getRepeaters()`. i18n keys in `en.json`. |
| `client/test/navigation-from-repeater.test.cjs` | Pure-mapper tests loading `SidenavComponent` with stubbed imports (009 pattern): canonical fields, aliases, view name→id, `[link]`/`[alarms]`, icon/image, permission + permissionRoles (object/JSON string/comma list), parent/children ordering, orphan/cycle/self-parent safety, deeper-descendant promotion, non-object rows skipped, nested `children` column. |
| Docs | `docs/HowTo-Repeater.md` (navigation section: config, column table, hierarchy, permissions, fallback), `CHANGELOG.md` Unreleased → Added. |
| Running project | Extend `fuxa.fuxa_menu` with the navigation columns, dedicated `NavigationMenu` DB data set on `@project-pg`, set `layout.navigation.repeaterData`, remove the static `Meniu` item and the 009 `MenuEntry`/`MainMenu` views + data set; single transaction + `pg_notify` reload; browser verification. |

## ADRs

- ADR-001: configuration on `NavigationSettings` + row-mapping contract.
- ADR-002: client-side permission filtering of DB items (server filter only
  sees static items).

## Verification

Unit tests for the mapper; ESLint on touched files; client suite at baseline
(161 pass / 16 known failures before this spec); server suite untouched
(1609 passing baseline); production build; browser check on the running
instance (menu items from the DB, click opens view, a child item expands).
Phase 6 verify report with per-AC evidence.
