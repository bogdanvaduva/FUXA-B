# Verify report 030 — Panel parameters (templates)

Date: 2026-12-17. Gate: **green** for the automated evidence; the project owner asked for the specs and the
implementation in one go ("create the specs artifacts and then start implementing"), then redirected to
the Panel ("lets rewrite everything for panel", ADR-004): the separate Template control was removed and
everything moved into the Panel. The manual checks in a browser (draw a Panel, open the dialog, run a view)
are not run here: no browser session on this machine; the static, type and unit evidence is below.

## Runs

| Check | Result |
|---|---|
| Client `node --test test/*.test.cjs` | **311 passing, 0 failing** (296 before + 15 in `template-params.test.cjs`) |
| TypeScript `npx tsc -p src/tsconfig.app.json --noEmit` | clean (0 errors) |
| ESLint on the changed TS files | clean (exit 0) |
| Angular build `npm run build` | succeeded (hash `677204ba58802028`, 11 s after the responsive pass); only the pre-existing warnings (socket.io-parser CommonJS, unused environment files) |
| Server suite | not re-run: **no server source file changed** (`git diff --name-only -- server` is only `package.json` / `package-lock.json`, the version stamp of the client build); the 2129 / 2 pending / 0 failing baseline is unchanged by construction |
| Docs | `### 3.1 Panel with parameters` (anchor `#31-panel-with-parameters`) linked from the CHANGELOG and Known limitations; no broken relative link added |

## Acceptance criteria

| AC | Evidence | Result |
|---|---|---|
| AC-1 A Panel fills `@p1`/`@p2` with tags of devices A/B and `@label` with a text | `template-params.test.cjs` "a tag parameter becomes a tag entry...", "a value parameter is its text"; runtime: `initElement` sets `placeholderValues` and `loadVariableMapping(getMapping(property))` before the view load (inspection) | Pass (static + unit) |
| AC-2 A Panel in a Repeater item inherits the item fields | `initElementAdded` passes the Repeater item fields (`itemValues`) to the Panel, merged over `parent.placeholderValues`; "an item parameter takes the field of the hosting view/item" | Pass (unit of the merge) |
| AC-3 A parameter wins over an inherited field | "inherited values are kept and a parameter of the same name wins"; with inherit off "an item parameter still reads the source" | Pass |
| AC-4 No view: no error | `initElement` returns the component without the view load when the view is missing; the editor shows the label only | Pass (inspection) |
| AC-5 A missing tag does not throw | `getTag` returns null, the entry is still built (`name` = id); "a tag id without a tag keeps the key" | Pass |
| AC-6 An older Panel with mapping rows still works | `fromMapping` reads the rows as parameters ("the legacy mapping rows are read as parameters"), `getMapping` keeps the rows for the tag binding | Pass (unit + inspection) |
| AC-7 Client tests pass, server unchanged | 307 / 0 failing; no server source change | Pass |
| AC-8 Docs updated | HowTo-Templates §3.1, CHANGELOG Unreleased, Known limitations, Code-Architecture (controls list + the helper), AGENTS notes | Pass |
| AC-9 A declared interface drives the dialog | `template-params.test.cjs` "the declared parameters of a view are part of its placeholders", "missing declared parameters are added with their default", "a required declared parameter is missing until a parameter fills it"; the View properties dialog edits the list (inspection) | Pass (unit + inspection) |
| AC-10 The library inserts a configured Panel | `template-params.test.cjs` "the template library is the views that declare an interface"; `onInsertTemplate` → `setModeParam` → `chackSetModeParamToAddedGauge` (inspection); the build passes | Pass (unit + inspection) |

## Findings during verification

- The first version was a separate **Template** control (its own type, dialog, registrations, sizing, test
  and spec). Per the owner it was folded into the Panel and removed: no `TemplateComponent`,
  `own_ctrl-template` or `GaugeTemplateProperty` is left (grep), and the docs/spec were rewritten
  (`030-panel-parameters`, ADR-004).
- The client build stamped the version of `package.json` / `package-lock.json` (client and server) and
  rebuilt `client/dist`: the Build commit is still to be made by the owner, as usual.
- Objects built in another `vm` context failed `deepStrictEqual` (different prototypes): the new test runs
  the transpiled module in this realm (`new Function`), not `vm.runInNewContext`.
- **Responsive pass of the Panel and View properties dialogs**: their rows wrap (the project style of spec
  023 ADR-004: a wrapping flex row, `fw-s` / `fw-m` / `fw-full` widths, `max-width: 100%`, a media query at
  600 px that stacks the parameter fields and removes the left paddings). The **Playwright overflow
  measurement at 360 / 768 / 1280 px was not run here** (no browser session in this environment): it is the
  remaining manual check, on the running app.
- **A template error only the AOT build catches**: `panel-property.component.html` used
  `<flex-device-tag>` instead of the `app-flex-device-tag` selector of `FlexDeviceTagComponent`. The default
  `npm run build` is JIT (`aot: false` in `angular.json`), so it passed; `npx ng build --configuration
  production` failed with NG8001 / NG8002. Fixed (`ca2145f1`, Build `19241c92`); the AOT production build
  then passed (hash `7a9da953f3cabfdb`, only the pre-existing qrcode CommonJS warning).

## Remaining limitations (docs/index.md)

A Panel is one embedded view per instance, a text bound to a tag parameter shows the tag entry (bind
`@p1.value` for the value), the declared interface is a design-time help (not a runtime check), and the
template library is the list of views that declare parameters (no separate store, no preview).
