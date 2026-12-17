# Data model 030 — Panel parameters (templates)

## 1. `GaugePanelProperty` (stored in the view, `GaugeSettings.property`)

| Field | Type | Meaning |
|---|---|---|
| `viewName` | string | Name of the content view (the template). Empty: nothing drawn. |
| `variableId` | string | Optional tag that switches the shown view (as before). |
| `scaleMode` | `PropertyScaleModeType` | none / contain / stretch of the content view. |
| `variablesMapping` | array | Legacy mapping rows (§4), kept for older projects. |
| `params` | array of `GaugeTemplateParam` | The parameter rows of the instance (§2). |
| `inheritPlaceholders` | boolean | Pass the hosting view's `placeholderValues` to the content view (default true when undefined). |

`GaugeSettings.type` is `'svg-ext-own_ctrl-panel'` (prefix of the drawn group's id).

## 2. A parameter (`GaugeTemplateParam`)

| Field | Type | Meaning |
|---|---|---|
| `name` | string | The placeholder used in the content view: `'@p1'` (a name without `@` is read as `@` + name). |
| `kind` | `TemplateParamKind` | `tag`, `value` or `item`. |
| `variableId` | string | kind `tag`: the tag id of any device; kind `item`: the field placeholder of the hosting view, e.g. `'@name'`. |
| `value` | string | kind `value`: the fixed text; kind `tag`: the initial value (optional). |

## 3. Values passed to the content view (`placeholderValues`)

`{ [placeholder: string]: any }`:

| Parameter | Entry |
|---|---|
| tag | `{ id: <tag id>, name: <tag name or id>, value: <param value or tag value>, timestamp: <tag timestamp> }` — a *tag entry* (`RepeaterUtils.isTagEntry`) |
| value | the text |
| item field | the field's value of the hosting view/item (also when inheriting is off) |
| inherited | the hosting view's value, unchanged (a Repeater item field, a tag entry, ...) |

Precedence: a parameter wins over an inherited field of the same name (ADR-001).

## 4. Legacy mapping row (`VariableMapItemType`)

`{ from: { variableId: '@name' }, to: { variableId: <tag id>, variableValue: <value> } }`: the tag rows bind
the content view (as before), and are read as `tag` parameters (or `value` parameters when no tag is set)
when `params` is absent.

## 5. Mapping of the content view

`PanelComponent.getMapping(property)` = the legacy rows + `TemplateParams.toMapping(params)` (tag
parameters only), passed to `FuxaViewComponent.loadVariableMapping`.

## 6. A declared view parameter (`ViewParameter`, `ViewProperty.parameters`)

| Field | Type | Meaning |
|---|---|---|
| `name` | string | The placeholder name the view expects: `'@p1'` (a name without `@` is read as `@` + name). |
| `default` | string | The value an instance starts with (a `value` parameter). |
| `required` | boolean | The instance dialog warns while it has no target. |

It is the interface of a view used as a template; the runtime ignores it (the values still come from the
instance's parameters and the inherited values).
