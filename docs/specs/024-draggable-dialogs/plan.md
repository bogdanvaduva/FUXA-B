# Plan 024 — Every dialog can be moved

PRD: [prd.md](prd.md).

## Approach

One document-level pointer handler replaces the per-template directive (ADR-001). It recognises a
handle by selector inside a dialog container, so every dialog with a title is draggable without an
attribute or a module declaration. The four dialogs without a title get a handle in their template
(ADR-002). Pointer events give mouse, touch and pen in one code path; positions are clamped to the
viewport (ADR-003).

## Parts

| Part | What |
|---|---|
| `_helpers/dialog-drag.ts` | Pure rules: handle and ignore selectors, `findHandle(target)`, `clamp(rect, viewport)`. Tested with `node --test`. |
| `_services/dialog-drag.service.ts` | Root service: listens to `pointerdown` on the document outside the Angular zone, moves the dialog with `MatDialogRef.updatePosition`, re-clamps moved dialogs on resize. Started from `AppComponent`. |
| `styles.css` | Move cursor, `touch-action: none` and no text selection on handles. |
| Templates | Handle bar for the date range dialog; the existing close bars of the view and webcam dialogs become the handle (the webcam body no longer moves the dialog). |
| `_directives/dialog-draggable.directive.ts` | Removed with its `AppModule` declaration; the `mat-dialog-draggable` attribute stays in the templates as a handle marker (no upstream template conflicts). |
| Tests | `client/test/dialog-drag.test.cjs`: rules, clamping, every dialog template has a handle. Chromium check of the built app (mouse, touch, edges, close icon). |

## Risks

- `updatePosition` sets the pane's margins (global position strategy), as the current directive does;
  dialogs opened with a custom position keep it until moved.
- A component that stops `pointerdown` propagation inside a title would block dragging: the listener
  uses the capture phase.
- Calling `preventDefault` on `pointerdown` would stop focus on controls: it is only called for a real
  handle press, never for an ignored control.

## Tasks

Two tasks: TASK-001 code and tests (then Build), TASK-002 docs and verify. See [tasks.md](tasks.md).
