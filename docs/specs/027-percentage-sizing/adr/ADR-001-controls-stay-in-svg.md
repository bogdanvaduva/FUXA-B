# ADR-001 — The controls stay in the SVG; a runtime pass resolves the percentages

Status: Accepted 2026-12-16 (approved with the plan).

## Context

A control of FR-1 is a group in the view's SVG: a `rect` and a `foreignObject` (`H-OXC_…`) whose `div`
(`D-OXC_…`) holds the control's page element, sized at `width: 100%; height: 100%` of the
`foreignObject`. The SVG has the designed width and height in pixels. CSS percentages on the `div` are
relative to the `foreignObject`, which is in SVG pixels, so a percent of the screen cannot be written in
CSS where the control is.

Alternatives:

1. **HTML overlay.** Take the sized controls out of the SVG and place them in an absolutely positioned
   layer over it, with CSS percentages. No script for resizing, but: the controls leave the drawing order
   (a shape drawn over a table would end up under it), every control and binding that looks the element up
   inside the SVG (`Utils.searchTreeStartWith`, events, visibility, hide/show actions, panels, repeater
   items) would need a second path, and upstream FUXA code would change in many places.
2. **Scale the SVG per control.** Not possible: a scale changes text and borders, which is the problem of
   "auto resize" the PRD wants to avoid.
3. **Runtime layout pass.** Keep the DOM; compute the pixels from the percentages for the current reference
   area and write them into the `rect` and `foreignObject` attributes.

## Decision

Option 3. A layout object per shown view resolves `GaugeSettings.sizing` against the reference area
(ADR-003), writes `x`, `y`, `width`, `height` of the `rect` and the `foreignObject`, and calls
`GaugesManager.checkElementToResize` for the controls that draw themselves at a given size. A
`ResizeObserver` reruns it, throttled to one pass per animation frame.

## Consequences

The drawing order, ids, events, visibility and actions work unchanged. The page element of the control
gets real pixel sizes, so its own CSS (repeater flex layout, table, iframe) reflows by itself. A short delay
of one frame after a resize is accepted. Rotated or skewed controls are excluded (plan, Risks).
