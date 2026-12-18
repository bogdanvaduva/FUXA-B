# Tasks 030 — Panel parameters (templates)

One task at a time, each with its evidence. Status: to run.

## TASK-001 The model and the pure helpers

`GaugePanelProperty.params` / `inheritPlaceholders`, `GaugeTemplateParam`, `TemplateParamKind` in
`_models/hmi.ts`; `TemplateParams` in `_helpers/template-params.ts`; `client/test/template-params.test.cjs`.

* **Given** parameters `[@p1 → tag t_1, @label → "Tank 1", @title → item field @name]` and inherited
  `{ '@name': 'PMP_1' }`, **when** `values` runs with a tag lookup, **then** it returns
  `{ '@name': 'PMP_1', '@p1': { id: 't_1', ... }, '@label': 'Tank 1', '@title': 'PMP_1' }` and a parameter
  of the same name would replace the inherited value; `toMapping` holds `@p1` only.
* **Given** a null parameter list or a null inherited map, **then** no throw and the other side is returned.
* **Given** legacy mapping rows, **then** `fromMapping` returns the tag and static rows as parameters.
* Evidence: `node --test test/template-params.test.cjs` passes (11 tests).

## TASK-002 The Panel control

`panel.component.ts`: `getParams`, `getMapping`, `initElement` (new `hmiService` / `itemValues` arguments,
values and mapping before the view load), `processValue` with the same mapping.

* **Given** a Panel with view "Detail" and a parameter to a tag, **when** the view runs, **then** the child
  view is loaded with the mapping and the built values.
* **Given** a Panel in a Repeater item, **then** the item fields are inherited.
* **Given** the editor, **then** the label `Panel: <name>` is shown.

## TASK-003 The property dialog

`panel-property/` (ts, html, scss): the parameter table (name, kind Tag / Value / Item field, target), the
content view's placeholders (add one, add all), the inherit checkbox, the mapping section with **Convert to
parameters**.

* **Given** a new Panel, **when** its dialog opens, **then** the property defaults (`params: []`,
  inherit true) and choosing a view lists its placeholders.
* **Given** mapping rows, **when** Convert is pressed, **then** they become parameters and the mapping is empty.
* **Given** OK, **then** the settings carry the edited property.

## TASK-004 Remove the separate Template control

Delete `gauges/controls/template/`; revert its registrations in `gauges.component.ts` (imports, lists,
switches, `isComponentGauge`, `getPrefixGaugeName`), `GaugeDialogType.Template`, the editor dialog branch,
the toolbar button, `app.module.ts`, `SIZABLE_TYPES` and its test line, the `editor.controls-template*` texts.

* **Given** the client, **then** no `TemplateComponent` / `own_ctrl-template` reference is left and the build passes.

## TASK-005 Docs

`docs/HowTo-Templates.md` §3.1 (Panel with parameters), `CHANGELOG.md` (Unreleased),
`docs/index.md` (Known limitations), `docs/Code-Architecture.md` (controls list + the helper).

* **Given** the docs, **then** they explain how to build a template with tags of several devices and its limits.

## TASK-006 Verification

Client tests, ESLint, `tsc`, the build, the server baseline, the docs links.

* **Given** the change, **when** the checks run, **then** the client tests pass (311), ESLint and `tsc` are
  clean, the build succeeds, the server suite matches its baseline, and `verify-report.md` records each AC.

## TASK-007 The declared interface (ADR-005)

`ViewProperty.parameters` (`ViewParameter`) edited in the View properties dialog; `TemplateParams.declared`
/ `syncDeclared` / `missingRequired` used by the Panel dialog (list, `*`, defaults, warning).

* **Given** a view declaring `@p1` (default "0", required) and `@label`, **when** the Panel dialog opens on
  it, **then** both names are listed, `@p1` is marked required and has a row with "0", and the warning shows
  while `@p1` has no target.
* **Given** the tests, **then** `declared`, `syncDeclared` (idempotent) and `missingRequired` (empty target
  does not count) pass.

## TASK-008 The template library (ADR-006)

`TemplateParams.templates`; `editor/template-library/` dialog; the toolbar button; `onInsertTemplate`;
`chackSetModeParamToAddedGauge` for a Panel.

* **Given** views declaring parameters, **when** the library opens, **then** they are listed with their
  parameters (`*` required) and Insert is disabled until one is chosen.
* **Given** a chosen template, **when** a Panel is drawn, **then** it has the view and one parameter per
  declared name with its default.
* Evidence: `template-params.test.cjs` "the template library is the views that declare an interface";
  the build passes.

