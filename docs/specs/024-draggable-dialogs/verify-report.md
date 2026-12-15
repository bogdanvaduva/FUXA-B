# Verify report 024 — Every dialog can be moved

Date: 2026-12-15. Gate: **green**, approved in advance by the project owner (see [prd.md](prd.md)).

## Runs

| Check | Result |
|---|---|
| Client `node --test test/*.test.cjs` (Windows, Node 22.23.3) | 213 passing, 0 failing (208 before + 5 new in `dialog-drag.test.cjs`) |
| ESLint on the new and changed TypeScript files | clean |
| Chromium on the built bundle (Build `401fb95d`, test server on port 1891, Setup and Settings dialogs at 1280 × 900 and 360 × 740) | 38 checks, 0 failed, no console errors |
| Server suite | not run: no server file changed (baseline stays 2125 passing, 2 pending, 0 failing) |

## Acceptance criteria

| AC | Evidence | Result |
|---|---|---|
| AC-1 every dialog template has a handle | `dialog-drag.test.cjs` "every dialog template has something to hold": all components that inject `MatDialogRef` / `MAT_DIALOG_DATA` (constructor or `inject()`), more than 80; it found the user information popup without one, which now has a drag bar | Pass |
| AC-2 mouse on the handle moves | Chromium: Setup and Settings moved by exactly (−60, 40) at both sizes | Pass |
| AC-3 touch moves, no scroll | Chromium (CDP touch events): moved by exactly (30, 25), page scroll unchanged, at both sizes | Pass |
| AC-4 close icon and content do not move | Chromium: a drag from the content (Setup panel text, Settings field) leaves the dialog in place; pressing the close icon does not move it and closes it | Pass |
| AC-5 stays reachable | Chromium: drags 5000 px past each edge keep ≥ 48 px on screen and the top inside; after shrinking the window to 60 % the moved dialog is back inside; unit test `clampPosition` | Pass |
| AC-6 opens at its usual place | Chromium: Settings, moved and closed, reopens at its first position | Pass |
| AC-7 unit tests | `findHandle` (title, title text, close bar, frame, host edge; content, controls in a title, close icon, outside a dialog) and `clampPosition` (inside, each edge, larger than the window, tiny window) | Pass |
| AC-8 container frame yes, content no | Unit test; Chromium: a press on the uncovered frame of Settings (the host's own edge) moves it by (20, 20); Setup has no uncovered frame (its content covers the surface), recorded as information | Pass |

## Notes

- Material's dialog surface has no padding, so the "container frame" is in practice the edge of the dialog
  component's host where its content leaves a gap; ADR-002 and the design say so.
- The runtime-only dialogs (view dialog, date range, scheduler confirmation, webcam, user information) were not
  opened in the browser: their handles are covered by the template test and the same selector rules.
- Remaining limitation (docs/index.md): positions are not remembered and dialogs cannot be resized.
