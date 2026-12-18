# ADR-001 — Parameters are inherited placeholder values plus explicit parameters

## Context

An instance of a Panel template must give its content view values. Two mechanisms already exist for a child view:

* `variablesMapping` (Panel): rows `{ from: { variableId: '@x' }, to: { variableId, variableValue } }`,
  applied by `FuxaViewComponent.applyVariableMappingTo` to the properties, actions, events and labels of
  the child view. The tag row binds a gauge to a tag; the static value is the gauge's initial value.
* `placeholderValues` (Repeater item, navigation): a map `{ '@name': value }` used by texts
  (`placeholderText`) and by dotted tag paths (`RepeaterUtils.getPlaceholderTagId`).

Each alone is incomplete: the mapping does not feed texts; the placeholder map does not bind a plain
`@name` to a tag (`getPlaceholderTagId` needs a dotted path).

## Decision

The Panel keeps both, with one rule: **inherited values first, explicit parameters last**.

1. `inherited = parent.placeholderValues` (a Repeater item, a view opened from one, a map point) when
   "inherit the values of the view" is on.
2. A parameter `@x → tag` gives the tag entry `{ id, name, value, timestamp }` and a mapping row
   `@x → tag id` (so a gauge bound to `@x` resolves to the tag, dotted or not).
3. A parameter `@x → value` gives that text.
4. A parameter `@x → item field @f` gives the value of `@f` in the hosting view/item (read from the source,
   also when inheriting is off).
5. The child view receives `placeholderValues = { ...inherited, ...parameters }` and the tag mapping.

## Consequences

* A parameter overrides an inherited field of the same name; unbound fields keep the item's value (AC-2, AC-3).
* A tag of any device can be bound in one instance, one parameter each (FR-4).
* A text bound to a tag parameter shows the tag entry; bind `@x.value` to show the value (same as a Repeater).
* A later template library only has to store this property; nothing here depends on the editor.
