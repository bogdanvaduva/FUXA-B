# ADR-004 — The Panel is the one embed control (no separate Template control)

## Context

The first version of spec 030 added a **Template** control (`svg-ext-own_ctrl-template`): a second control
that embeds a view, next to the **Panel** (`svg-ext-own_ctrl-panel`), which already embeds a view and has a
variables mapping, a scale mode and a navigation target. The owner asked: "what about putting panel on
steroids and give it all that template aspire to do", then "lets rewrite everything for panel".

## Decision

The template parameters live on the **Panel**. The Template control is removed (nothing was released):
the concept "template" is a **view designed with `@name` parameters**, instantiated by a Panel.

## Reasons

* One embed control, one dialog, one code path: no duplicate to explain, maintain and document.
* The Panel already has what a template host needs: view embedding, scale mode, `variableId` view
  switching, being a navigation target ("set view in panel"), and the older variable mapping.
* A saved Panel keeps working: `params` is optional, the legacy mapping is read as parameters.
* The Repeater case improves too: a Panel inside an item gets the item's fields.

## Consequences

* The dialog grows (parameters, placeholders, inherit, mapping): the parameter section is shown only with
  a view, the mapping is labelled as the older way and can be converted.
* The name "Panel" stays; "Template" is the documented pattern. Renaming the control later is a label
  change, not a second implementation.
* The next increment (declared parameters on the view with defaults and required validation) applies to
  every Panel at once.
