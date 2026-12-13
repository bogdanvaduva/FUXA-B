# Tasks 010

One task at a time (AGENTS.md, Phase 5). Client changes ship with a production
rebuild of `client/dist` in a separate "Build" commit. Spec artifacts were
approved by the user on 2026-12-13 ("approve now and the rest").

| Task | Content | Acceptance |
|---|---|---|
| TASK-1001 | Model + runtime: `repeaterData`/`repeaterLine` on `NavigationSettings`; `SidenavComponent` injects `AuthService`, pure static `mapRepeaterRowsToNavItems(rows, views)` (design §3), `loadItemsFromRepeater` called from `setLayout` (success replaces items + permission filter + translation/id pass; error/missing keeps static items). New `client/test/navigation-from-repeater.test.cjs` (stubbed-import load, 009 pattern) covering canonical fields, aliases, view name→id, `[link]`/`[alarms]`, icon/image, permission, permissionRoles object/JSON/string, parent ordering, orphan/cycle/self-parent, grandchild promotion, nested `children`, non-object rows skipped, non-array input | **Given** the test cases, **when** `node --test` runs them, **then** all pass (AC-1…AC-5 mapper half) |
| TASK-1002 | Editor: data-set + line selectors and hint in Layout → Navigation (`layout-property.html/.ts`), i18n keys in `en.json`; ESLint on touched files | **Given** a data set chosen in the editor, **when** saved and reopened, **then** `repeaterData`/`repeaterLine` round-trip (AC-6, code-level; interactive check pending sign-in, as in 009) |
| TASK-1003 | Docs: `HowTo-Repeater.md` navigation section (config, column table, hierarchy, permissions, fallback), `CHANGELOG.md` Unreleased → Added | **Then** an integrator can feed the side menu from the docs alone |
| TASK-1004 | Gates + build: client tests (only the 16 known baseline failures), ESLint clean, production build, server suite untouched check | **Then** suites at baseline and `client/dist` matches sources (AC-8) |
| TASK-1005 | Running-project migration (design §5): extend `fuxa.fuxa_menu`, `NavigationMenu` data set on `@project-pg`, set `layout.navigation.repeaterData`, remove static `Meniu` item + `MenuEntry`/`MainMenu` views + old data set, NOTIFY reload; browser-verify sidenav items, subgroup expansion and clicks | **Given** the reloaded server, **then** the side menu shows the DB rows directly and clicking opens the named view (AC-7, AC-1 end-to-end) |
| TASK-1006 | Phase 6 verify report (`verify-report.md`): every AC against test/browser evidence | **Then** the gate is green or deviations are recorded |
