# ADR-001 (009): resolve `@field` destinations at the Repeater click dispatch

## Status

Proposed with spec 009.

## Context

`RepeaterComponent.bindItemEvents` already intercepts clicks on rendered items, builds the
item's placeholder values (`@field` → value) and merges them into each template event's
`actoptions.placeholderValues` before `runEvents`. The navigation actions then read the fixed
`actparam` as the destination viewref (`onPageRequest`, `onOpenCard`, `openDialog`,
`openWindow`, `onSetViewToPanel` — all resolve through `getView`, which matches view id or
name).

## Decision

In that same mapping step, when the event is a navigation action and `actparam` is exactly
`@field` with a non-empty placeholder value, replace `actparam` with the field value. All
other events pass through unchanged. The resolution is a pure static helper on
`RepeaterComponent`, covered by a client test that loads the component with stubbed imports
(the existing `element-visibility.test.cjs` pattern).

## Consequences

- Non-Repeater navigation is provably untouched: `bindItemEvents` only runs for Repeater
  items, and fixed destinations are returned as-is.
- The destination view keeps receiving the item placeholders (FR-4), so a parameterized
  destination view and per-item destinations compose.
- Dynamic-map markers keep their separate handling (non-goal); they can reuse the helper later
  if wanted.
- An editor-written `@field` destination outside a Repeater template simply matches no view
  (no-op), identical to an unknown fixed destination today.
