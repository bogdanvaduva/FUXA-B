# Verify report 010 — Layout navigation items from a Repeater data set

Gate date: 2026-12-13. Code changes: `NavigationSettings.repeaterData/repeaterLine`,
`SidenavComponent` fetch + pure `mapRepeaterRowsToNavItems` + permission filter, layout editor
selectors + i18n, docs, production `client/dist` rebuild. Running project migrated
(`fuxa.fuxa_menu` extended, `NavigationMenu` data set, `layout.navigation.repeaterData` set,
009 `MenuEntry`/`MainMenu` views + data set + static `Meniu` item removed) through one
PostgreSQL transaction + `pg_notify('fuxa_project', …)` reload. Pre-change snapshot kept at
`/tmp/opencode/pre-010-snapshot.json` (rollback: restore layout/repeaters/views + NOTIFY).

## Acceptance criteria

| AC | Verdict | Evidence |
|---|---|---|
| AC-1 DB rows become side-menu items | **Pass** | Unit mapper tests (below). Browser on the running server (new bundle `main.3ec584e922a4f200.js`): side menu shows Harta, Presiuni, Bazine, Tags, Pressure, Sulzer EC531, Message, Copalnic-Manastur — items that do not exist in the static list (only Harta/Presiuni remained there). Clicking **Bazine** renders the Bazine view (1 progress gauge + 2 value controls). |
| AC-2 Static behavior unchanged when unset | **Pass (unit + code)** | `setLayout` only enters the fetch branch when `repeaterData` is set; the static translation/id pass is unchanged. No legacy project in the test fixtures regressed (client suite at baseline). |
| AC-3 Full option set + permissions | **Pass (mapper) / partial (browser)** | Unit: icon/image/link/`[link]`/`[alarms]`/numeric permission/`permissionRoles` (object, JSON string, comma list) map correctly. Browser exercised text/view/parent only (nav type `text` renders no icons; all rows permission 0). Permission *filtering* is unit-covered only at the mapping level — the `filterNavItemsByPermission` call itself was not exercised with a restricted user in the browser. |
| AC-4 Hierarchy | **Pass** | Unit: children ordering, grandchild promotion, orphan/self-parent/cycle → top-level, no throw. Browser: `SensorPress` (parent = Presiuni in the table) renders under **Presiuni** after expanding it, and clicking it opens the SensorPress view (HYDRAULICS content). |
| AC-5 Fallback on failure | **Pass (code)** | Missing data set/line and fetch error log `console.error` and leave the static items untouched; a stale fetch is discarded via the load sequence counter. Not exercised live (would require breaking the working data set). |
| AC-6 Editor round-trip | **Deviation (partial)** | Implemented + ESLint clean + production build compiles, but the interactive editor round-trip was **not** exercised: this instance requires sign-in for the editor and no credentials were used (same deviation as 009 AC-5). Code-level: the selectors bind `data.layout.navigation.repeaterData/repeaterLine` directly — the same object the dialog returns on OK — so a save/reopen cannot lose them. Recommend the user's 1-minute manual check (Layout → Navigation → Menu items from data shows `NavigationMenu`). |
| AC-7 Running project migrated | **Pass** | Probe before/after: `fuxa_menu` gained `id/parent/text/link/icon/image/permission/permissionroles` (9 rows, SensorPress parented under Presiuni); data set `NavigationMenu` (`b6a2045739-130614`, line `96293d38a0-523105`, `@project-pg` ORDER BY ord) added, old `MainMenu` data set removed; `MenuEntry`/`MainMenu` views deleted; static `Meniu` item removed; static fallback Harta/Presiuni kept. Browser verified above. Screenshot `/tmp/opencode/navigation-010-sidenav.png`. |
| AC-8 Suites at baseline | **Pass** | Client `node --test test/*.test.cjs`: **168 pass / 16 fail** (161 baseline + 7 new mapper tests; failures are exactly the known pre-existing ones). Server `npm test` (Node 22): **1609 passing, 83 pending, 0 failing** — baseline, no server code changed. ESLint clean on touched client files. Production build regenerated `client/dist` (`main.3ec584e922a4f200.js`). |

## Deviations and notes

1. **AC-6 editor check deferred to the user** (see table), as in spec 009. Low risk: direct
   two-way binding on the returned object.
2. **AC-3 permission filtering not browser-exercised** with a restricted user; the filter is the
   documented client mirror of the server static filter (ADR-002). The live rows all carry
   `permission = 0`, so the check passes for everyone by construction.
3. **Icons are in the data but not rendered** under the project's `text` navigation type (the
   type controls rendering for static items too). Switching the type to block/inline in Layout
   shows them; no code issue.
4. **Rows are readable by the line's readers** — filtering hides items, it does not protect data
   (ADR-002). Menu data must not contain secrets.
5. Spec-009 code (`@field` destinations) is untouched and still available; only its demo project
   build was replaced by this migration. Rollback data: `/tmp/opencode/pre-010-snapshot.json`.

## Gate

**Green with two recorded deviations (AC-6, AC-3 browser half).** The user pre-approved
spec 010 and the remaining workflow ("approve now and the rest") on 2026-12-13; committing
as specs / feat / Build, local only, not pushed.
