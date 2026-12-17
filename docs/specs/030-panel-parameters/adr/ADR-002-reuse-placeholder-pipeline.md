# ADR-002 — The parameters reuse the placeholder and mapping pipeline

## Context

The Panel could resolve its parameters itself, or lean on `FuxaViewComponent`, which already resolves `@`
placeholders for every embedded view (Panel, card, dialog, Repeater items).

## Decision

The parameters add **no new resolution code**. `PanelComponent.initElement` creates a
`FuxaViewComponent` (as it already did), sets `placeholderValues`, calls `loadVariableMapping` with the
legacy rows and the tag parameters, and `loadHmi(view, true)`. The child view does the rest with its
existing rules.

## Consequences

* Every fix to the placeholder pipeline (texts, dotted paths, events, actions) applies to every Panel template.
* The template behaves exactly like a view opened with values; its limits are the pipeline's limits,
  documented in HowTo-Templates.
* The pure part left to test is `_helpers/template-params.ts` (values, mapping, legacy rows, placeholders),
  loaded with stubs like the other client tests.
