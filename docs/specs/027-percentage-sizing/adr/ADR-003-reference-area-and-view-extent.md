# ADR-003 — Reference area per view; the SVG takes the size of its content

Status: Accepted 2026-12-16 (approved with the plan).

## Context

FR-3 measures percentages against the visible area of the view, FR-8 against the container of an
embedded view, FR-7 against the designed size with "auto resize". The SVG of the view keeps its designed
width: on a 390 px phone a 1024 px wide SVG still makes the page scroll sideways, even when every control
on it is 100 % wide.

## Decision

- **Reference area.** The content box (without scrollbars) of the element that holds the view:
  the view area of the home page for the main view (it already excludes the header bar and the side menu),
  the panel, dialog or card body for a child view. With "auto resize", or when the area cannot be measured
  (0 × 0, hidden), the designed size of the view.
- **Repeater items.** Their size is the template view's designed size; sized controls inside are resolved
  once against it.
- **View extent.** Only for a view with at least one sized control: after each pass the SVG's `width` and
  `height` become the larger of the reference area and the extent of the content (every element's bounding
  box, the sized ones as resolved). Elements drawn outside the area still scroll into view; empty designed
  space no longer does. A view without sized controls keeps its designed size (FR-10).

## Consequences

A phone shows a 100 %-wide control without a sideways scrollbar. The bounding boxes of the fixed elements are measured once after load (they do not change with
the area); a hide/show of an element does not change the extent.
