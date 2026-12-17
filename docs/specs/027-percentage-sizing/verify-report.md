# Verify report 027 — Controls sized in percent of the screen

Date: 2026-12-16. Gate: **green**, approved in advance by the project owner ("approved, go ahead with the design,
approve the implementation, verify, test and commit").

## Runs

| Check | Result |
|---|---|
| Client `node --test test/*.test.cjs` (Windows, Node 22.23.3, Playwright Chromium) | 252 passing, 0 failing (235 before + 7 in `control-sizing.test.cjs` + 10 in `view-sizing.test.cjs`) |
| ESLint on the new and changed TypeScript files | clean |
| `tsc -p src/tsconfig.app.json --noEmit`, Angular build | clean (the build warnings were there before) |
| Chromium on the built bundle (Build `bbfe9dbb`, version 1.3.7-3578, test server on port 1891, security off, project with a 1024 × 768 main view holding two repeaters 100 % wide and a 600 px panel showing a view with a 100 %-wide repeater) | runtime 5 + panel 3 + editor 13 checks, 0 failed, no page errors |
| Previous build (`client/dist` of `b3c70025`) on the same project | 3 checks, 0 failed |
| Server suite | not run: no server file changed (the server stores the view items as they come; the test project round-tripped `sizing` unchanged through `POST /api/project`) |

## Acceptance criteria

| AC | Evidence | Result |
|---|---|---|
| AC-1 px/% for the controls of FR-1 only | Unit: `isSizable` for the 10 types (prefixes equal each component's `TypeTag`) and false for button, input, select, switch, slider, value, pipe, bag, shapes. Chromium editor: the Size panel shows width 100 % / height px 300 / left 0 % / top px 60 for a repeater; no Size panel for a plain rectangle; it is its own panel right under Transform and collapses/opens | Pass |
| AC-2 100 % wide fills 1280 / 768 / 390, no sideways scroll, items wrap | `view-sizing.test.cjs` at the three widths; built app: both repeaters as wide as the window at 1280, 768 and 390 px, `scrollWidth` of the area and of the page equal to the window, 120 items of 150 px in 15 / 24 / 60 rows | Pass |
| AC-3 50 % at left 50 % in the right half | `view-sizing.test.cjs` at 1280 and 390 (also top 10 %, height 50 %) | Pass |
| AC-4 min 320 / max 800 | `view-sizing.test.cjs`: 320 px in a 300 px window (the area scrolls), 800 px at 1280; unit `resolveRect` | Pass |
| AC-5 window, rotation, side menu, header; state kept | `view-sizing.test.cjs` (768 → 390 × 844 → 844 × 390, header hidden, side menu 200 px, search text and scroll kept, `onResized` per change, nothing after `stop()`); built app: the same at four sizes with the text and scroll of the content kept | Pass |
| AC-6 auto resize keeps the designed size | `view-sizing.test.cjs` `scaled`: 100 % = 1024 px, SVG 1024 × 768; the auto-resize and panel contain/stretch wiring is in `FuxaViewComponent.startSizingLayout` / `PanelComponent.processValue`; the editor shows the note (`editor.sizing-autoresize`) | Pass (scaled mode not opened in the built app) |
| AC-7 100 % in a 600 px panel | `view-sizing.test.cjs`; built app: the child view's repeater is 600 px in the 600 px panel and stays 600 px when the window goes to 390 px | Pass |
| AC-8 editor: unit, mark, mouse resize, undo | Chromium editor: the canvas shows 100 % at 1024 px with the dashed outline; 50 % typed → 512 px and saved; height switched to % starts at 39.06 % (300 / 768); a mouse drag of the east grip to 666 px shows and saves 65.04 %; the view opened again shows 666.01 px; a drag then Ctrl+Z saves 65.04 % again; all px → `sizing` and the mark removed. Unit: `syncSizing` (changed pixels follow, clamped pixels keep the value), Size component logic | Pass |
| AC-9 views without sizing unchanged | `view-sizing.test.cjs`: no sized control → no layout, the SVG untouched; `FuxaViewComponent` creates nothing without sized controls | Pass |
| AC-10 previous build | Previous bundle on the project: the repeater stays at its drawn 900 px with no error; its editor moves another control and saves the view, and `sizing` of both repeaters is still in the project | Pass |
| AC-11 docs | `docs/HowTo-Views.md` section 7 (how to, what the space is, the two-repeater phone screen, limits), `docs/Code-Architecture.md`, `docs/index.md` (what bSCADA adds, Known limitations), `CHANGELOG.md` Unreleased, `AGENTS.md` | Pass |

Other task items: a change of the view size keeps the percentages and copy/paste copies `sizing` — covered by the
source checks of `control-sizing.test.cjs` and by `applySizingToCanvas`, which the built-app check exercises on every
view load; the view property dialog itself was not driven in the browser.

## Findings during verification

- **The runtime page had a minimum width of 640 px** (`.work-home` in `app.component.scss`, from upstream): on a
  390 px phone the view area was 640 px and the page scrolled sideways, so AC-2 failed in the built app although the
  layout itself was right. The minimum width is removed (design gap; recorded in the design and the CHANGELOG).
- **Placement of the Size panel**: changed on the owner's request during the work, from a panel after Interactivity
  to its own panel right under Transform.
- **Flicker with the scrollbars** (found in use, 2026-12-17): a view a few px larger than its area (a 100 % wide
  repeater at x = 3, the gap under the inline SVG) made the area's scrollbars come and go; each change resized the
  view again, so the page was redrawn every frame (120 attribute changes in 2 s on the built app with real
  scrollbars; headless Chromium hides scrollbars by default, which is why the checks above missed it). Fixed in
  `ViewSizingLayout.stableArea`: when the area returns to a size laid out just before, the layout stays at the
  smallest of those sizes until the area takes another size. Test `view-sizing.test.cjs` "does not loop with the
  scrollbars" (launched without `--hide-scrollbars`: 186 changes in 0.5 s before the fix, 0 after); built app: no
  layout change in 2 s.
- Browser checks must select with real mouse clicks: `svgEditor.selectOnly` called from a test runs outside the
  Angular zone and the side panel does not refresh (noted in `AGENTS.md`).

## Remaining limitations (docs/index.md)

Only page controls can be sized in percent; rotated or skewed controls can't; no automatic rearranging on narrow
screens; the editor shows the designed size only.
