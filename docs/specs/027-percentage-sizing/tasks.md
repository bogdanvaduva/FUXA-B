# Tasks 027 — Controls sized in percent of the screen

Status: Done 2026-12-16 (approved in advance with the implementation, see [data-model.md](data-model.md); verification in [verify-report.md](verify-report.md)).

Design: [design.md](design.md). One task at a time, each with its own commit; the client Build is its own commit
after the code tasks.

## TASK-001 — Model and sizing rules

Files: `_models/hmi.ts` (`SizeUnit`, `SizeValue`, `GaugeSizing`, `GaugeSettings.sizing`),
`_helpers/control-sizing.ts`, `client/test/control-sizing.test.cjs` (rules part).

- **Given** a control type of FR-1, **when** `isSizable` is called, **then** it is true; for a button, input, select,
  switch, slider, value, shapes and pipe it is false, and every prefix equals the component's `TypeTag`.
- **Given** a sizing with a 100 % width, min 320, max 800, **when** resolved in areas 300 / 1280 px wide, **then**
  the width is 320 / 800; a px dimension keeps the designed value; left/top % are percent of the area.
- **Given** invalid values (out of range, min > max, not numbers), **when** normalized, **then** they are dropped and
  `sizingErrors` names them; a sizing without a percent dimension normalizes to null.
- **Given** stored 50 % and pixels changed on the canvas, **when** `syncSizing` runs, **then** the value follows the
  pixels; **given** pixels equal to the clamped resolution, **then** the value stays.
- `isTranslation` and `contentExtent` behave as in design §1.

## TASK-002 — Runtime layout in views and panels

Files: `_helpers/view-sizing-layout.ts`, `fuxa-view/fuxa-view.component.ts`, `gauges/controls/panel/panel.component.ts`,
`client/test/view-sizing.test.cjs`.

- **Given** a 1024 × 768 view with a repeater 100 % wide in a container 1280 / 768 / 390 px wide, **when** laid out,
  **then** the control is as wide as the container's content box, the container has no horizontal scrollbar, and
  the flex items wrap (AC-2).
- **Given** 50 % wide at left 50 %, **then** it sits in the right half (AC-3); min/max as in AC-4.
- **Given** the container is resized (window, side menu, header), **then** the control follows within a frame,
  keeps the scroll position and input text (AC-5), and `onResized` is called with the new size.
- **Given** `scaled`, **then** the rectangles equal the designed ones and the SVG keeps its designed size (AC-6).
- **Given** a nested 600 px container, **then** a 100 % control is 600 px wide (AC-7).
- **Given** a translated control, **then** its offset is respected; **given** a rotated one, **then** it is skipped.
- **Given** a view without `sizing`, **then** `controlsOf` is empty and the view creates no layout (AC-9).
- `FuxaViewComponent` starts/stops the layout as in design §3; the panel passes `scaledByParent`.

## TASK-003 — Editor Size section

Files: `editor/control-sizing/control-sizing.component.{ts,html,scss}`, `app.module.ts`, `editor/editor.component.{ts,html}`,
`styles.css`, `assets/i18n/en.json`, `client/test/control-sizing.test.cjs` (source part).

- **Given** a selected control of FR-1, **then** the Size panel is shown with px/% for width, height, left, top and
  min/max for width/height; for other elements it is hidden (AC-1).
- **Given** a change in the Size panel, **then** `sizing` is stored (normalized; removed when all px), the canvas
  shows the control at the designed size, the group gets `data-sizing="%"` and the dashed outline (AC-8).
- **Given** a mouse resize then a save, **then** the percentage follows the pixels; undo then save restores it (AC-8).
- **Given** a change of the view size, **then** the percent controls keep their percentages (pixels rewritten).
- **Given** copy/paste of a sized control, **then** the copy has the same `sizing`.
- With zoom "auto resize" the panel shows the note; a rotated control shows the panel disabled.

## TASK-004 — Build

`cd client && npm run build`; commit `client/dist` and the stamped package files as "Build".

## TASK-005 — Docs and verification

- `docs/HowTo-Views.md` section "Sizing controls in percent" (how to, phone-friendly main screen with two repeaters,
  limits); `docs/Code-Architecture.md` (helpers, view hook); `CHANGELOG.md` Unreleased; `docs/index.md` Known
  limitations; `AGENTS.md` notes (AC-11).
- Built-app check on a test server (design §5) and `verify-report.md` with every AC.
