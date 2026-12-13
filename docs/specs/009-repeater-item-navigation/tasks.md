# Tasks 009

One task at a time (AGENTS.md, Phase 5). Client changes ship with a production rebuild of
`client/dist` in a separate "Build" commit.

| Task | Content | Acceptance |
|---|---|---|
| TASK-901 | Runtime: `navigationActions` + pure static `resolveNavigationParam(action, actparam, placeholderValues)` in `repeater.component.ts`; use it in the `bindItemEvents` event map. New `client/test/repeater-item-navigation.test.cjs` loading the component with stubbed imports: five navigation actions resolve `@view`; fixed destination unchanged; missing/null/empty/blank field unchanged; onSetValue not resolved; non-string unchanged | **Given** the test cases of design §3, **when** `node --test` runs them, **then** all pass (AC-1…AC-4 helper half) |
| TASK-902 | Editor: in both destination blocks of `flex-event.component.html`, `@`-destinations render as text input, fixed ones as the view select, plus the switch button (`item.actparam = '@'`); i18n key `gauges.property-event-destination-item-field` in `en.json`. ESLint on touched files | **Given** a template event with destination `@view`, **when** the dialog reopens, **then** the text input shows `@view`; **given** a fixed view, **then** the select shows it (AC-5) |
| TASK-903 | Docs: `HowTo-Repeater.md` (@field destination + menu pattern), `HowTo-Templates.md` §3 bullet, `CHANGELOG.md` Unreleased → Added | **Then** `grep -n "@view" docs/HowTo-Repeater.md` shows the pattern; an integrator can build the menu from the docs alone |
| TASK-904 | Gates + build: client tests (only the 16 known baseline failures), ESLint clean, production build `npm run build -- --configuration production`, `git diff` review that only the intended client files + `dist` changed | **Then** suite at baseline and `client/dist` matches the sources (AC-7) |
| TASK-905 | Project build on the running instance (design §4): `fuxa.fuxa_menu` + reader grant, `MainMenu` DB line (`@project-pg`), `MenuEntry` + `MainMenu` views, `Meniu` navigation item, single transaction + `pg_notify` reload. Verify: line SQL as reader, `GET /api/daq/sql/repeater` rows, browser: entries render, click opens the named view | **Given** the running server reloaded via NOTIFY, **when** `MainMenu` opens, **then** one entry per menu row renders and clicking one opens its `view` (AC-6, AC-1 end-to-end) |
| TASK-906 | Phase 6 verify report (`verify-report.md`): every AC against test/browser evidence | **Then** the gate is green or deviations are recorded with user-approved follow-ups |
