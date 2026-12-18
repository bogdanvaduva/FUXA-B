# Design 030 — Panel parameters (templates)

PRD: [prd.md](prd.md) · Plan: [plan.md](plan.md) · Data model: [data-model.md](data-model.md) ·
ADRs: [ADR-001](adr/ADR-001-template-parameters.md), [ADR-002](adr/ADR-002-reuse-placeholder-pipeline.md),
[ADR-003](adr/ADR-003-name-syntax.md), [ADR-004](adr/ADR-004-panel-is-the-template-host.md).

## 1. Model (`_models/hmi.ts`)

```ts
export interface GaugePanelProperty {
    viewName: string;
    variableId: string;
    scaleMode: PropertyScaleModeType;
    /** legacy mapping rows { from: { variableId: '@name' }, to: { variableId, variableValue } } */
    variablesMapping?: any[];
    /** spec 030: the named parameters an instance fills (the content view uses '@name') */
    params?: GaugeTemplateParam[];
    /** spec 030: pass the '@' values of the view that holds the control to the content view (default true) */
    inheritPlaceholders?: boolean;
}
export enum TemplateParamKind { tag = 'tag', value = 'value', item = 'item' }
export interface GaugeTemplateParam {
    name: string;          // '@p1' (or 'p1')
    kind: TemplateParamKind;
    variableId?: string;   // tag id (tag) or '@name' field of the hosting view (item)
    value?: string;        // fixed value (value) or initial value (tag)
}
```

## 2. Pure helpers (`_helpers/template-params.ts`)

`TemplateParams` (no Angular import, only the model):

* `key(name)`: `'@'` + name when missing; null for an empty name.
* `values(params, inherited?, getTag?, source?)`:
  * starts from `{ ...(inherited || {}) }`;
  * tag parameter → `{ id, name: tag?.name ?? id, value: param.value ?? tag?.value, timestamp }`;
  * value parameter → its text (empty: ignored);
  * item parameter → `source['@' + field]` when defined (`source` = the hosting view/item values, read
    also when `inherited` is null);
  * a name-less parameter, a tag parameter without tag are skipped.
* `toMapping(params)`: the tag parameters as
  `{ from: { variableId: '@p1' }, to: { variableId, variableValue } }`.
* `fromMapping(mapping)`: the legacy rows as parameters (tag row → `tag`, static row → `value`).
* `viewPlaceholders(view)`: every `@name` in the view items (JSON scan), sorted: the names an instance can fill.

## 3. Panel control (`gauges/controls/panel/panel.component.ts`)

* `getParams(property)`: `property.params ?? fromMapping(property.variablesMapping)`.
* `getMapping(property)`: the legacy rows plus `toMapping(params)` when `params` is set.
* `initElement(..., isview?, parent?, hmiService?, itemValues?)`:
  * editor (`!isview`): the label (as today), return null;
  * view: `source = { ...parent?.placeholderValues, ...itemValues }`,
    `inherited = inheritPlaceholders !== false ? source : null`,
    `componentRef.instance.placeholderValues = TemplateParams.values(getParams(property), inherited, getTag, source)`
    (`getTag` reads `hmiService.projectService.getTagFromId` and `hmiService.variables`),
    `componentRef.instance.loadVariableMapping(getMapping(property))`, then the existing
    `processValue` (view load, scale mode).
* `processValue`: unchanged, but reloads `getMapping(property)` (a view switch keeps the parameters).
* `initElementAdded` (gauges.component.ts) passes `this.hmiService` and `itemValues` to the Panel.

## 4. Property dialog (`panel-property/`)

`PanelPropertyComponent` (MatDialog):

* data: `{ settings, dlgType, names, devices, views, view }`;
* fields: name, view (`mat-select`), target tag (`flex-device-tag`), scale mode, inherit checkbox;
* **Parameters of the content view**: the placeholders of the view (buttons: add one / add all), one row per
  parameter (name input, kind select Tag / Value / Item field, `flex-device-tag` / text input / text input);
* **Variable mapping (older projects)**: `flex-variables-mapping`, with **Convert to parameters** when it
  has rows (the rows become parameters, the mapping is emptied);
* OK writes `data.settings.property`.

## 5. Tests (`client/test/template-params.test.cjs`)

Loads `_helpers/template-params.ts` with the model stubbed (`ts.transpileModule` + `new Function`) and
checks `values` (tag entry, missing tag, value, item field, inheritance and precedence, inherit off, name
normalization, ignored parameters, null inputs), `toMapping`, `fromMapping` and `viewPlaceholders`.

## 7. Declared interface (ADR-005)

A view declares its template interface in its properties (`ViewProperty.parameters`, edited in the
View properties dialog): `ViewParameter { name, default?, required? }`.

* `TemplateParams.declared(view)` reads it; `viewPlaceholders(view)` adds the declared names to the
  scanned ones.
* `TemplateParams.syncDeclared(params, declared)`: a declared name not present gets a `value` row with its
  default; idempotent.
* `TemplateParams.missingRequired(params, declared)`: the required names whose row has no target (a tag, an
  item field, a non-empty value).
* The Panel dialog calls `syncDeclared` on open and when the view changes, shows `*` after a required name
  and a warning line while `missingRequired` is not empty. The runtime does not check it.

## 8. Template library (ADR-006)

* `TemplateParams.templates(views)`: the views whose `property.parameters` is not empty (the library,
  no separate storage).
* `TemplateLibraryComponent` (`editor/template-library/`): a dialog opened by the toolbar button
  **Insert a template**; it lists the templates (name, parameter chips, `*` for required), filters them by
  name or parameter, previews the selected view (`svgcontent` through the `keepHtml` pipe) and answers the
  chosen view.
* `EditorComponent.onInsertTemplate`: on a view, `setModeParam = { viewName, params: syncDeclared([], declared(view)) }`
  then `setMode('own_ctrl-panel')`.
* `GaugesManager.chackSetModeParamToAddedGauge`: a Panel drawn with such a param gets
  `viewName`, `params` and `inheritPlaceholders = true` in its property.
* `EditorComponent.checkGaugeAdded`: when the added element came from a template param, the Panel
  properties dialog opens (after 100 ms) so the targets are filled at once.

## 9. Verification

Client `node --test test/*.test.cjs`; ESLint on the changed TS files; `tsc --noEmit`; the Angular build
(AOT templates); server suite unchanged (no server file touched); docs links. The verify report records
the numbers and the ACs.
