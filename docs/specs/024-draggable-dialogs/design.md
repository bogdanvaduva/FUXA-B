# Design 024 — Every dialog can be moved

Plan: [plan.md](plan.md). There is no stored data (no data model).

## `client/src/app/_helpers/dialog-drag.ts`

```ts
export const DIALOG_CONTAINER = '.mat-mdc-dialog-container, mat-dialog-container';
export const DRAG_HANDLES = '[mat-dialog-title], .mat-mdc-dialog-title, [mat-dialog-draggable], ' +
    '.dialog-header, .dialog-modal-close, .dialog-drag-handle';
export const DRAG_IGNORE = 'button, a[href], input, textarea, select, mat-select, mat-icon, ' +
    '.material-icons, [contenteditable], [role="button"]';
export const DIALOG_FRAME = '.mat-mdc-dialog-container, mat-dialog-container, .mdc-dialog__container, ' +
    '.mat-mdc-dialog-surface, .mat-mdc-dialog-component-host';
export const KEEP_VISIBLE = 48;
// handle element for a press on target, or null (inside a dialog, not on an ignored control)
export function findHandle(target: Element | null): Element | null;
export interface Box { left: number; top: number; width: number; height: number; }
// clamped left/top for a dialog box in a viewport
export function clampPosition(box: Box, viewWidth: number, viewHeight: number, keep = KEEP_VISIBLE):
    { left: number; top: number };
```

`findHandle`: a target that is itself a `DIALOG_FRAME` element is its own handle (the container frame);
otherwise `handle = target.closest(DRAG_HANDLES)`; null if missing or not inside a
`DIALOG_CONTAINER`; null if `target.closest(DRAG_IGNORE)` is a descendant of the handle (a control in the
handle). The `.dialog-modal-close` bar is an `<a>` without `href`, so it is not ignored itself.

`clampPosition`: `left ∈ [keep − width, viewWidth − keep]`, `top ∈ [0, viewHeight − keep]`; when the
range is empty (tiny window) the lower bound wins.

## `client/src/app/_services/dialog-drag.service.ts`

`@Injectable({ providedIn: 'root' })`, depends on `MatDialog`, `NgZone`, `DOCUMENT`.

- `start()` (idempotent): outside the zone, `document.addEventListener('pointerdown', onDown, true)` and
  `window.addEventListener('resize', onResize)`.
- `onDown(e)`: only `e.isPrimary` and `e.button === 0`; `handle = findHandle(e.target)`; `container` =
  `handle.closest(DIALOG_CONTAINER)`; `ref = dialog.openDialogs.find(r => r.id === container.id)`;
  `pane = container.closest('.cdk-overlay-pane')`. Missing any → ignore. Otherwise `preventDefault()`
  (no text selection or scroll), remember start point and `pane.getBoundingClientRect()`, listen to
  `pointermove`/`pointerup`/`pointercancel` on the document.
- `onMove(e)`: `pos = clampPosition({ left: start.left + dx, top: start.top + dy, width, height }, ...)`;
  `ref.updatePosition({ left: pos.left + 'px', top: pos.top + 'px' })`; marks the ref as moved
  (`WeakSet`).
- `onUp`: remove the move/up listeners.
- `onResize`: for each open, moved ref, clamp its pane's current rect and update when it changed.
- `stop()` for tests.

`AppComponent` injects the service and calls `start()` in its constructor.

## Styles (`client/src/styles.css`)

```css
.mat-mdc-dialog-container [mat-dialog-title], .mat-mdc-dialog-container .mat-mdc-dialog-title,
.mat-mdc-dialog-container [mat-dialog-draggable], .mat-mdc-dialog-container .dialog-header,
.mat-mdc-dialog-container .dialog-modal-close, .mat-mdc-dialog-container .dialog-drag-handle {
    cursor: move; touch-action: none; user-select: none;
}
.dialog-drag-handle { display: block; height: 14px; margin: -8px 0 4px; }
```

Controls inside handles keep their own cursor (`cursor: pointer` on the close icons already).

## Templates

- `gui-helpers/daterange-dialog`: `<div class="dialog-drag-handle"></div>` first in the container.
- `home/userinfo.dialog.html` (user information popup, found by the regression test): the same bar.
- `gui-helpers/webcam-player/webcam-player-dialog`: `mat-dialog-draggable` moves from the body `div`
  to the `.dialog-modal-close` bar.
- The six titles without the attribute need nothing (the title is a handle by selector).
- `app.module.ts`: remove `DialogDraggableDirective`; delete the directive file (and
  `modal-position.cache.ts` if nothing else uses it).

## Tests

`client/test/dialog-drag.test.cjs` (`node --test`, TS through `ts.transpileModule` + `vm`, DOM-free):

- `clampPosition` at each edge, inside, and with a box larger than the window;
- `findHandle` on a fake element tree (`closest` / `contains`): title, control in title, content, outside
  a dialog, close bar, close icon in the close bar;
- every component under `src/app` that injects `MatDialogRef` or `MAT_DIALOG_DATA` has a template with
  a `DRAG_HANDLES` match.

Chromium check of the built bundle (Playwright, scratchpad script): AC-2 … AC-6.
