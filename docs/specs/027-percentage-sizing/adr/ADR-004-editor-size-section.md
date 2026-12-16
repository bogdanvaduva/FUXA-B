# ADR-004 — A Size section in the editor's side panel; the canvas stays at the designed size

Status: Accepted 2026-12-16 (approved with the plan).

## Context

FR-9 asks for the unit in the control's properties, a mouse resize that updates the percentage and a visible
mark. Options: a field in every control's property dialog (about ten dialogs, shared with upstream), the
svg-edit width/height inputs (minified third-party code), or one section in the side panel that already
shows the selected element's settings (interactivity, id, class).

## Decision

One **Size** section in the editor's side panel, a panel of its own right under the *Transform* panel (where x,
y, width and height are; placed there by the project owner on 2026-12-16), shown when the selected element is a
single control of FR-1. Per dimension (width, height, left, top): unit px/%, value, and for width/height min and max in px.
It writes `GaugeSettings.sizing` and the matching pixels at the designed size into the SVG.

The canvas always shows the designed screen: the view's width × height is the reference area. The SVG
pixels are the truth on the canvas: before each save the percent dimensions whose pixels were changed (mouse
resize, move, arrow keys, undo) are recomputed from them with `syncSizing`; pixel dimensions stay pixels. So
an undo of a mouse resize also restores the percentage. A change typed in the Size section is not on the
svg-edit undo stack. A percent-sized control gets a dashed outline in the editor only. With the zoom "auto resize" the section shows that percentages follow the designed size.

## Consequences

No change to the property dialogs. The engineer sees the control at the designed size; the look on a phone
is checked in the browser (the how-to explains how, with the browser's device mode). A rotated or skewed
control shows the section disabled with a note.
