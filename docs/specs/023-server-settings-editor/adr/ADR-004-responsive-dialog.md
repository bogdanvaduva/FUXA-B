# ADR-004 — The Settings dialog is made responsive with CSS only

Status: Accepted 2026-12-15.

## Context

The dialog has a fixed 810 px content width, a 700 px minimum for the tab group, `style="width: Npx"` on
most fields, and rows of inline-block fields with left margins. Options: a layout library (Angular Flex
Layout is deprecated), the CDK `BreakpointObserver` with per-size templates, or CSS.

## Decision

CSS only, in the component's stylesheet:

- the content is `width: 810px; max-width: 100%`; the dialog is opened with `maxWidth: 96vw`;
- rows are `display: flex; flex-wrap: wrap; gap`, so fields go to the next line when there is no room;
- field widths are classes (`fw-xs` … `fw-xl`, `fw-full`) with `max-width: 100%`, replacing the inline
  widths;
- the System tab's two columns wrap below 700 px; long notes wrap; the tab bar uses Material's own
  pagination;
- below 600 px, the dialog's padding is reduced and the action buttons stay in view.

## Consequences

- One template for every size, no new dependency, no change to the logic.
- Verified in Chromium at 360, 768 and 1280 px by measuring the overflow of every tab.
