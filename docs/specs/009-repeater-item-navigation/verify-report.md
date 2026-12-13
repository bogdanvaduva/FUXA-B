# Verify report 009 — Repeater item navigation

Gate date: 2026-12-13. Code changes: `repeater.component.ts` (resolution), flex-event editor +
`en.json`, docs, production `client/dist` rebuild. Project data built on the running instance
(PostgreSQL store, project `default`) through the multi-instance NOTIFY reload.

## Acceptance criteria

| AC | Verdict | Evidence |
|---|---|---|
| AC-1 per-item destination | **Pass** | `client/test/repeater-item-navigation.test.cjs` 5/5 (all five navigation actions resolve `@view`). Browser on the running server: `MainMenu` renders 9 entries from `fuxa.fuxa_menu`; clicking **Bazine** leaves the menu and renders the Bazine view (1 `svg-ext-gauge_progress` + 2 `svg-ext-value`). |
| AC-2 fixed destinations unchanged | **Pass** | Unit: fixed actparam returned unchanged. Resolution lives only in `bindItemEvents` (Repeater items); the project's existing MainView Repeaters (PMP/PMN) still rendered live values on load in the same browser check. |
| AC-3 missing field is a no-op | **Pass (unit)** | Unit: missing/`null`/empty/blank field returns `@view` unchanged → `getView` finds no view → nothing opens. Not exercised in the browser (would need a bogus menu row). |
| AC-4 non-navigation untouched | **Pass** | Unit: onSetValue/onToggleValue/onSetInput/oniframe/onOpenTab/onMonitor/onRunScript/onclose all return actparam unchanged. |
| AC-5 editor round-trip | **Deviation (partial)** | Implemented + ESLint clean + production build compiles, but the interactive editor round-trip was **not** exercised: this instance requires sign-in for the editor (`secureOnlyEditor`) and no credentials were used. Evidence is code-level: `@`-destinations render the text input, other destinations the existing select; the value is the same `item.actparam` string either way, so a save/reopen round-trip cannot lose it. Recommend a 1-minute manual check by the user in the editor. |
| AC-6 built menu works | **Pass** | `GET /api/daq/sql/repeater` for the new line returns the 9 rows through the reader-login path (server reloaded via `pg_notify`, confirmed by `/api/project` containing `MainMenu`/`MenuEntry`); browser: header navigation **Meniu** → `MainMenu` → 9 labelled entries → click **Bazine** → Bazine view. |
| AC-7 suites at baseline | **Pass** | Client `node --test test/*.test.cjs`: 161 pass / 16 fail (exactly the known pre-existing failures; +5 new). Server `npm test` (Node 22): **1609 passing, 83 pending, 0 failing** — baseline counts, no server code changed. Production build regenerated `client/dist` (new hashed `main.0de41fc3198fa763.js`). ESLint clean on touched client files. |

## Deviations and notes

1. **AC-5 editor check deferred to the user** (see table). Low risk: one-way binding on the same
   stored string; the only failure mode would be visual.
2. **Menu rows reference views by name.** Renaming a view in the editor changes the name the row
   matches; ids would survive a rename. By-name rows were chosen (human-maintainable in the
   table — see `data-model.md`).
3. **Variables mapping with `@field` destinations**: actoptions mappings still apply to whichever
   view opens; the editor has no fixed view to map against for `@…` destinations, so mappings are
   effectively a fixed-destination feature (documented behavior, no code change).
4. Project build is data-only and reversible (design §4 rollback): drop `fuxa.fuxa_menu`, the two
   views, the `MainMenu` data set and the `Meniu` navigation item, then NOTIFY. The build script
   used is kept outside the repo (`/tmp/opencode/build-main-menu-009.mjs`, idempotent).

## Gate

**Green with one recorded deviation (AC-5).** Recommendation: approve the gate, do the 1-minute
editor check when convenient, and commit (specs / feat / Build), not pushed.
