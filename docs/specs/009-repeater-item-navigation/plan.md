# Plan 009 — architecture

## Components touched

| Component | Change |
|---|---|
| `client/src/app/gauges/controls/repeater/repeater.component.ts` | In `bindItemEvents`, resolve an `@field` navigation destination from the clicked item's placeholder values before running the template events. Pure static helper so it is unit-testable. |
| `client/src/app/gauges/gauge-property/flex-event/` | Destination editor: `@`-destinations shown/edited as text, a switch into `@field` mode; fixed destinations keep the view select. |
| `client/src/assets/i18n/en.json` | One new key for the switch/hint. |
| `client/test/repeater-item-navigation.test.cjs` | New: the resolution helper (navigation actions, fixed destinations, missing/empty fields, non-navigation actions). |
| `docs/HowTo-Repeater.md`, `docs/HowTo-Templates.md`, `CHANGELOG.md` | Document `@field` destinations (menu pattern included). |
| Running project `default` (PostgreSQL store) | One-off data: `fuxa.fuxa_menu` table + reader grant, `MainMenu` Repeater data line, `MenuEntry`/`MainMenu` views, header-navigation entry — applied through the multi-instance NOTIFY path, no server restart. |

## Decisions

- **ADR-001**: resolve at the Repeater click dispatch (the only place item fields exist),
  not inside the view loader.
- No server change: the DB line, the views and the reload path all exist. The menu table is
  integrator-owned data in the project database, read through the existing reader-login node
  (`@project-pg`), like the project's existing DB lines.
- Whole-string placeholders only (`@view`), matching how `@field` is used for texts and tag
  bindings elsewhere in the Repeater.

## Alternatives considered

- **Resolve in `loadPage`/`getView`** from `options.placeholderValues`: rejected — `getView` is
  called before placeholder values are assigned, and every navigation path (menus, scripts,
  panels) would need the same guard; the dispatch point already has the item in hand and has
  the smallest blast radius (ADR-001).
- **CLIENT-script workaround** (`onclick` with the item in `this`): the raw code has no
  `$setView`/$script-service bridge (no global), so it cannot navigate; rejected as not
  workable in this build.
- **Set-value to an internal tag + on-change script**: the set-value parameter is a literal
  too, so the field value cannot be written either; rejected.
