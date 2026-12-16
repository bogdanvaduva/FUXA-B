# Design 027 — Controls sized in percent of the screen

Status: Approved 2026-12-16 (approved in advance with the implementation, see [data-model.md](data-model.md)).

Plan: [plan.md](plan.md). Data: [data-model.md](data-model.md).

## 1. Rules: `client/src/app/_helpers/control-sizing.ts`

Pure functions, no Angular, no DOM (tested with `node --test` through `ts.transpileModule`).

```ts
export interface Rect { x: number; y: number; width: number; height: number; }
export interface Area { width: number; height: number; }

export const SIZABLE_TYPES: string[];                       // data-model.md
export const SIZING_RANGES = { percent: { width: [1, 100], height: [1, 100], left: [0, 100], top: [0, 100] },
                               px: [0, 100000] };

export function isSizable(type: string): boolean;           // startsWith one of SIZABLE_TYPES
export function normalizeSizing(sizing: any): GaugeSizing | null;
    // keeps the valid percent dimensions (numbers in range, min/max valid and min ≤ max, else dropped);
    // null when no percent dimension is left
export function sizingErrors(sizing: GaugeSizing): string[];
    // keys of the invalid fields for the editor ('width.value', 'height.min', 'width.minmax', ...)
export function resolveRect(sizing: GaugeSizing, designed: Rect, area: Area): Rect;
    // width  = '%' ? clamp(area.width  * value / 100, min, max) : designed.width   (same for height)
    // x      = '%' ? area.width  * value / 100 : designed.x                         (same for top)
    // rounded to 0.01 px
export function syncSizing(sizing: GaugeSizing, current: Rect, designedArea: Area): GaugeSizing;
    // editor, before saving: for each percent dimension, when the current pixels differ by more than 0.5 px
    // from resolveRect(sizing, current, designedArea) the pixels were changed by the mouse (or undo):
    // value = round(px / designedArea * 100, 2), limited to the range; otherwise the stored value stays
    // (so a min/max that clamps at the designed size does not overwrite the value)
export function isTranslation(m: { a, b, c, d, e, f }): boolean;   // |a−1|,|d−1|,|b|,|c| < 1e-6
export function contentExtent(area: Area, fixed: Area, rects: Rect[]): Area;
    // max(area, fixed extent, right/bottom of every resolved rect), rounded up to whole px
```

## 2. Runtime layout: `client/src/app/_helpers/view-sizing-layout.ts`

```ts
export interface SizedControl { id: string; sizing: GaugeSizing; }
export interface ViewSizingOptions {
    designed: Area;                         // view.profile width × height
    scaled: boolean;                        // auto resize, or a panel with scaleMode contain/stretch
    onResized?: (id: string, width: number, height: number) => void;
    observe?: boolean;                      // default true; tests call layout() themselves
}
export class ViewSizingLayout {
    static controlsOf(items: DictionaryGaugeSettings): SizedControl[];  // isSizable + normalizeSizing
    constructor(svg: SVGSVGElement, area: HTMLElement, controls: SizedControl[], options: ViewSizingOptions);
    start(): void;      // measures, first layout(), then a ResizeObserver on area → one layout per animation frame
    layout(): void;     // one pass
    stop(): void;       // disconnects the observer, cancels a pending frame
}
```

**start()** For each control: finds the group (`document`-independent: `svg.querySelector('[id="…"]')`), its
`rect` and its `foreignObject` (first child of each kind). The offset matrix is
`inverse(svg.getScreenCTM()) × foreignObject.parentNode.getScreenCTM()` (`getCTM` relative to the root);
when it is not a translation (rotated, skewed or scaled control or ancestor group) the control is skipped
with a console warning. The designed rectangle (in root coordinates) is the `foreignObject`'s `x/y/width/height`
plus the offset. The fixed extent is measured once: the sized groups are hidden (`display: none`), the root's
`getBBox()` gives the right/bottom of everything else, then they are shown again. A control removed by visibility
(spec 008) is not found and skipped.

**layout()**
1. Area: `scaled` → `designed`; otherwise `area.clientWidth × area.clientHeight` (content box without scrollbars);
   0 in a dimension → the designed value.
2. Per control: `r = resolveRect(sizing, designed, area)`; writes `x = r.x − offset.e`, `y = r.y − offset.f`,
   `width`, `height` on the `rect` and the `foreignObject` (only the attributes that changed); calls
   `onResized(id, width, height)` when the size changed since the last pass.
3. Not `scaled`: the root SVG gets `width`/`height` = `contentExtent(area, fixed, rects)`; a `viewBox`, if present,
   is set to `0 0 width height` so nothing is scaled.

The pass is idempotent: a scrollbar that appears because of it changes the area once, and the next pass is stable.

## 3. Views: `fuxa-view.component.ts` (`// bSCADA:` hooks)

- New input `scaledByParent = false`; `PanelComponent.processValue` sets it from the panel's `scaleMode`
  (`contain` / `stretch` → true) before `loadHmi`.
- `private sizingLayout: ViewSizingLayout`. In `loadResolvedHmi`, after `loadWatch`: when
  `ViewSizingLayout.controlsOf(this.view.items)` is not empty and the view is an SVG view, create it with
  - `svg` = `dataContainer.querySelector('svg')`,
  - `area` = `dataContainer.parentElement.parentElement` (the host's container: home `#container`, the panel's
    `div`, the card, the dialog body),
  - `designed` = `view.profile` width/height,
  - `scaled` = (`!child` and layout zoom `autoresize`) or `scaledByParent`,
  - `onResized` = `mapControls[id]?.resize?.(height, width)` (chart, graph); the other controls reflow by CSS.
  It is stopped where the view is cleared (start of `loadResolvedHmi` with a previous id) and in `ngOnDestroy`.
- Views without sized controls create nothing (FR-10).

The runtime page (`.work-home` in `app.component.scss`) has no minimum width (it was 640 px, from upstream): with
it, a 390 px phone got a 640 px view area and a sideways scroll (found in verification).

Repeater items render the template view at its designed size, so a percent dimension of a control in a template
resolves to the designed pixels already in the SVG: no code in the repeater.

## 4. Editor

### Size section (`editor/control-sizing/control-sizing.component.*`, declared in `AppModule`)

In the right bar, an expansion panel **Size** of its own, right under the *Transform* panel (the project owner's
choice, 2026-12-16: "size should be under Transform", "size is a separate tab under Transform"), shown when
`selectedElement` is one control with `isSizable(type)`.

```ts
@Input() sizing: GaugeSizing;          // the selected control's GaugeSettings.sizing
@Input() rect: Rect;                   // its rectangle on the canvas
@Input() designed: Area;               // current view's profile
@Input() autoResize: boolean;          // layout zoom = autoresize → note
@Input() disabled: boolean;            // not a translation (rotated / skewed) → note
@Output() changed = new EventEmitter<GaugeSizing | null>();
```

One row per dimension (width, height, left, top): a unit toggle `px` / `%`, the value (for `%`), and for
width/height `min px` / `max px`. Invalid fields (`sizingErrors`) are marked and not emitted. Switching a
dimension to `%` starts at its designed pixels in percent; switching back to `px` keeps the pixels.

### Editor component (`// bSCADA:` hooks in `editor.component.ts`)

- `onSizingChanged(sizing)`: `ga.sizing = normalizeSizing(sizing) ?? undefined`; writes the rectangle
  `resolveRect(sizing, current, designed)` into the control's `rect` and `foreignObject` (minus the translation
  of its ancestors), sets/removes `data-sizing="%"` on the group, refreshes the selection box
  (`svgEditor.selectOnly([group])`), calls `gaugesManager.checkElementToResize`, then `onSaveProject()`.
- `getContent()` (every save and view switch reads the SVG through it): first `syncSizingFromCanvas()`: for every
  item of the current view with `sizing`, `syncSizing(sizing, rectOf(group), designed)`; this covers mouse resize,
  move, arrow keys and undo (the SVG pixels are the truth on the canvas). The `eleresized` callback also runs it,
  so the Size section shows the new percentage at once.
- `applySizingToCanvas()`: writes the pixels of the percent controls for the designed size (`resolveRect`) and sets
  `data-sizing`; run when a view is loaded (after its controls are initialised) and by
  `onViewPropertyChanged(view)` before `setDocProperty`, so a change of the view size keeps the stored percentages.
- The geometry of a control (parts, translation, rectangle) comes from `controlGeometry` in
  `view-sizing-layout.ts`, shared with the runtime; `applyRect` writes it.
- `onCopyAndPaste`: `gaDest.sizing` = deep copy of `gaSrc.sizing`.
- Mark: `styles.css` — `#svgcanvas g[data-sizing] > foreignObject { outline: 1px dashed #3b90ff; outline-offset: -1px; }`
  (editor canvas only; the runtime view is not inside `#svgcanvas`).

### Texts (`assets/i18n/en.json`)

`editor.sizing` "Size", `editor.sizing-width` "Width", `editor.sizing-height` "Height", `editor.sizing-left`
"Left", `editor.sizing-top` "Top", `editor.sizing-min` "Min px", `editor.sizing-max` "Max px",
`editor.sizing-autoresize` "With zoom 'auto resize' the view is scaled: percentages
follow the view's designed size.", `editor.sizing-disabled` "A rotated or skewed control cannot be sized in
percent.", `editor.sizing-help` "Percent of the space where the view is shown (window without header and menu, or
the panel / card / dialog)."

## 5. Tests

| File | What |
|---|---|
| `client/test/control-sizing.test.cjs` | `isSizable` (every type of FR-1 yes; button, input, shapes no; prefixes equal the components' `TypeTag`), `normalizeSizing`, `sizingErrors`, `resolveRect` (percent, min/max, px kept, left/top), `syncSizing` (changed pixels → new value, clamped unchanged → value kept), `isTranslation`, `contentExtent`; source checks: model field, copy/paste copies `sizing`, save calls the sync, `en.json` keys, Size panel in the template. |
| `client/test/view-sizing.test.cjs` | Chromium (Playwright): the transpiled `control-sizing` + `view-sizing-layout` on a page with a home-like container and a 1024 × 768 view SVG with two repeater-like groups (one translated): widths 1280 / 768 / 390 (AC-2: fills the width, no horizontal scrollbar, flex items wrap), left/top % (AC-3), min/max (AC-4), resize + header/side-menu change of the container, scroll and input kept (AC-5), scaled (AC-6), nested container 600 px (AC-7), view without sizing untouched (AC-9), rotated control skipped. |
| Built app (verify) | Server on a test port with a project whose main view has two 100 %-wide repeaters and a panel: 1280 / 390 px, rotation, side menu; editor Size section (AC-1, AC-8). |
