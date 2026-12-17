# Plan 030 — Panel parameters (templates)

PRD: [prd.md](prd.md). Status: approved by the project owner on 2026-12-17 (specs and implementation in
one go, then "lets rewrite everything for panel").

## Approach

The Panel already embeds a `FuxaViewComponent` in its container and has a variables mapping. The
parameters are added to it, not to a new control (ADR-004):

* the **content view** is designed with `@name` placeholders only (ADR-003), like a Repeater template;
* an instance has **parameters**: `@name` → a tag of any device, a fixed value, or an item field;
* the runtime reuses `FuxaViewComponent` (ADR-002): tag parameters become `variablesMapping` rows
  (`plainVariableMapping`, `@name` → tag id) and tag entries in `placeholderValues`; fixed values and item
  fields are `placeholderValues` too; the values of the hosting view (Repeater item, navigation) are
  inherited unless a parameter binds the same name (ADR-001);
* the pure helpers live in `_helpers/template-params.ts`, tested alone; the Panel keeps its scale mode,
  `variableId`, navigation target and editor label.

Nothing changes on the server: the parameters live in the view (`GaugePanelProperty`), saved with the
project like any gauge.

## Parts

| Part | Files |
|---|---|
| Model | `_models/hmi.ts`: `GaugePanelProperty.params` / `inheritPlaceholders`, `GaugeTemplateParam`, `TemplateParamKind`. |
| Pure helpers | `_helpers/template-params.ts`: `key`, `values`, `toMapping`, `fromMapping`, `viewPlaceholders`. |
| Control | `gauges/controls/panel/panel.component.ts`: `initElement` takes `hmiService` and `itemValues`, builds the values and the mapping; `getParams` / `getMapping`; `processValue` reloads with the same mapping. |
| Property dialog | `panel-property/`: the parameter table (name, kind, target), the placeholders of the view, the inherit checkbox, the mapping section with **Convert to parameters**. |
| Registration | `gauges.component.ts` (`initElementAdded` passes `hmiService` and `itemValues` to the Panel). |
| Texts | `en.json`: `template.property-*`. |
| Tests | `client/test/template-params.test.cjs`: values, mapping, legacy mapping, placeholders. |
| Docs | `docs/HowTo-Templates.md` §3.1, `CHANGELOG.md`, `docs/index.md`, `docs/Code-Architecture.md`, AGENTS notes. |

## Risks

* **Two binding paths** (parameters and legacy mapping): the mapping stays authoritative for gauges, the
  parameters feed texts; the conversion button empties the mapping when used; a test fixes the precedence.
* **A missing tag** must not throw: the entry keeps the id, the mapping row is harmless.
* **Heavy content**: each Panel is one `FuxaViewComponent`; documented, not changed here.
* **A bloated Panel dialog**: the parameter section only shows with a view; the mapping section is labelled as the older way.

## Tasks

TASK-001 the model and the pure helpers with their test; TASK-002 the Panel control; TASK-003 the property
dialog; TASK-004 the removal of the separate Template control (files, registrations, toolbar, i18n);
TASK-005 the docs; TASK-006 verification. See [tasks.md](tasks.md).

## ADRs

* [ADR-001](adr/ADR-001-template-parameters.md) — Parameters are inherited placeholder values plus explicit parameters
* [ADR-002](adr/ADR-002-reuse-placeholder-pipeline.md) — The parameters reuse the placeholder and mapping pipeline
* [ADR-003](adr/ADR-003-name-syntax.md) — The template's names are `@name` placeholders
* [ADR-004](adr/ADR-004-panel-is-the-template-host.md) — The Panel is the one embed control (no separate Template control)
* [ADR-005](adr/ADR-005-declared-interface.md) — The interface is declared on the view, checked in the instance dialog
* [ADR-006](adr/ADR-006-library-is-declared-views.md) — The template library is the list of views that declare an interface
