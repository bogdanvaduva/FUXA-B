# Plan 027 — Controls sized in percent of the screen

Status: Approved 2026-12-16 by the project owner ("approved, go ahead with the design, approve the implementation, verify, test and commit").

PRD: [prd.md](prd.md) (approved 2026-12-16, Q-1 to Q-3 as proposed).

Client only: the server stores the view as it does today and needs no change.

## Approach

The controls stay where they are: inside the view's SVG, as a group with a `rect` and a `foreignObject`
that holds the control's page element (ADR-001). The percent settings are an optional `sizing` object on
the element's settings, next to `property`; the SVG keeps the pixel size of the designed screen, so a
view without `sizing`, or opened by an older build, renders as today (ADR-002).

At runtime a layout pass per shown view resolves the percentages against the view's **reference area**
and writes the resulting pixel rectangles into the SVG. A `ResizeObserver` on the reference area runs the
pass again on every change of the window, orientation, side menu or header bar. After the pass the view's
SVG takes the width and height its content needs, so a phone no longer scrolls over the designed width
(ADR-003). With the layout zoom "auto resize" the reference area is the designed size (FR-7). Controls
that draw themselves at a given size (chart, graph, bag, …) are told the new size through the existing
`GaugesManager.checkElementToResize`, the same call the editor makes after a mouse resize; the repeater,
table, iframe, image and video reflow by CSS.

In the editor the settings are edited in a **Size** section inside the *Transform* panel of the side panel, shown for the controls of
FR-1 only. The canvas always shows the control as on a screen of the designed size; a mouse resize or move
recomputes the percentages from the new pixels (ADR-004).

## Parts

| Part | What |
|---|---|
| `_models/hmi.ts` | `GaugeSizing` (`width`, `height`, `left`, `top`: each `{ unit: 'px' \| '%', value, min?, max? }`), optional `GaugeSettings.sizing`. |
| `_helpers/control-sizing.ts` | Pure rules, tested with `node --test`: `SIZABLE_TYPES` (FR-1), `isSizable(type)`, `resolve(sizing, designed, area)` → rectangle in px (percent, min/max, translate offset), `syncSizing(sizing, rect, area)` (editor: px → %), `contentExtent(rects)`. |
| `_helpers/view-sizing-layout.ts` | Runtime layout pass for one view: collects the sized controls of the view, observes the reference area, applies the rectangles to `rect` + `foreignObject`, resizes the SVG, calls the resize callback for the controls that need it. One frame per burst of changes (`requestAnimationFrame`). |
| `fuxa-view/fuxa-view.component.ts` | Creates the layout after `loadHmi` when the view has sized controls, disposes it on view change and destroy; reference area = host container (window view), the panel / dialog / card container (child view, FR-8), designed size with "auto resize". |
| Repeater | Item views have the template's fixed size: a percent of it is the designed pixels already in the SVG, so the items need no code (FR-8, design §3). |
| `editor/` | Size section inside the Transform panel of the side panel (unit px/%, value, min, max per dimension, note for "auto resize"); on a canvas resize/move of a sized control, `syncSizing` updates the percentages; a mark on percent-sized controls (dashed outline in the editor only). |
| `assets/i18n/en.json` | Texts of the Size section. |
| Tests | `client/test/control-sizing.test.cjs` (rules, compatibility of a view without `sizing`), `client/test/view-sizing.test.cjs` with Playwright Chromium (built app: 1280 / 768 / 390 px, rotation, side menu, panel, previous-build compatibility). |
| Docs | `docs/HowTo-Views.md` section "Sizing controls in percent" with a phone-friendly main screen; `docs/Code-Architecture.md`; CHANGELOG; Known limitations (rotated controls, no breakpoints, drawn elements in px). |

## Decisions

- [ADR-001](adr/ADR-001-controls-stay-in-svg.md) — the controls stay in the SVG; percentages are resolved by
  a runtime layout pass, not by moving the controls to an HTML overlay with CSS percentages.
- [ADR-002](adr/ADR-002-sizing-in-gauge-settings.md) — the percent settings live in `GaugeSettings.sizing`;
  the SVG keeps the designed pixels as fallback.
- [ADR-003](adr/ADR-003-reference-area-and-view-extent.md) — reference area per view and the view's SVG
  sized to its content when it has sized controls.
- [ADR-004](adr/ADR-004-editor-size-section.md) — the editor edits the settings in a side-panel section and
  keeps the canvas at the designed size.

## Risks

- **Transforms.** svg-edit may leave a `transform` on a group. A translation is taken into account;
  a control that is rotated, skewed or scaled cannot be sized in percent (the section is disabled with a
  note, the setting is ignored at runtime). Listed as a known limitation.
- **Overlap.** Percent sizes can make controls overlap other elements on a small screen. This is what the
  engineer asked for (no automatic rearranging, Q-2); the how-to shows how to stack controls.
- **Resize loops.** A control that changes the size of the reference area (e.g. a scrollbar appearing)
  could make the observer fire again. The pass is idempotent and runs at most once per frame; the SVG size
  is computed from the area without its scrollbars.
- **Controls with their own resize code.** Chart, graph, bag, slider and switch redraw through their
  `resize`; tables, scheduler and recipe through CSS. AC-2/AC-5 check each kind in the browser.
- **Upstream merges.** `fuxa-view` and `gauges` are shared with FUXA: the new code is in new helper files,
  with short `// bSCADA:` hooks in the shared components.

## Tasks

Expected split (decided in `tasks.md`): model and rules; runtime layout in views and panels; repeater
items; editor Size section and canvas sync; browser tests and Build; docs and verify.
