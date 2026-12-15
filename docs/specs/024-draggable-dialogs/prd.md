# PRD 024 — Every dialog can be moved

Status: Approved 2026-12-15 by the project owner ("make all dialogs draggable"; approval: "yes and also add
draggable to mat-dialog-container", then "add back never by its content"), together with the plan, design,
tasks and the verification gate.

## Problem

Most dialogs of the editor and the runtime can already be moved by their title (attribute directive
`mat-dialog-draggable`, 85 templates), but not all, and not everywhere:

1. **Six dialogs with a title cannot be moved:** EtherNet/IP module, generic EtherNet/IP tag, projects,
   info, sign-in, recipe progress.
2. **Five dialogs have no title to hold:** a view opened as a dialog at runtime, the date range picker,
   the user information popup, the scheduler confirmation and the webcam player (which is moved by its whole body, video included).
3. **Mouse only.** The directive listens to `mousedown`/`mousemove`: on a touch screen (panel PC, tablet)
   no dialog can be moved, and pressing the title scrolls the page instead.
4. **A dialog can be lost.** Nothing stops a dialog from being dragged off the screen, title included;
   it can then only be closed with Escape (if allowed) or by reloading the page. The same happens when the
   window gets smaller after a move.
5. **A new dialog is not draggable unless someone remembers the attribute,** and the directive only works
   in components declared in `AppModule`.

## Users

Engineers in the editor (property dialogs cover the drawing they edit), operators at runtime (view
dialogs, alarms, scheduler, webcam, date range), on desktop and touch screens.

## Functional requirements

- **FR-1** Every dialog opened with the dialog service, in the editor and at runtime, can be moved.
- **FR-2** A dialog is moved by its handle: its title, or for a dialog without a title its header bar
  (the bar of the close button, the scheduler header) or a thin drag bar added at its top, or by the frame
  of its container (`mat-dialog-container` and its surface, where the press lands on the frame itself).
  Never by its content (fields, drawings, video, a runtime view, anything inside the dialog component
  that is not a handle).
- **FR-3** Pressing a control inside a handle (close icon, button, field) does its job and does not move
  the dialog.
- **FR-4** Mouse, touch and pen work the same way. A drag on a handle does not scroll the page or select
  text.
- **FR-5** A dialog always stays reachable: at least 48 px of its handle stays on screen while dragging,
  and after the window is resized.
- **FR-6** The handle shows a move cursor.
- **FR-7** A dialog opens where it does today (centred, or the position its caller gives); moving one
  dialog does not move others.
- **FR-8** A dialog added later is draggable without extra code when it has a title; a regression test
  fails for a dialog template without a handle.
- **FR-9** No change to how a dialog looks, except the cursor and the thin drag bar of the date range
  picker and the user information popup.

## Out of scope

Resizing dialogs; remembering positions between openings; floating panels that are not dialogs (they
already move: the tester, the tutorial, runtime cards and iframes use `ngDraggable`); the editor's side
panels.

## Acceptance criteria

- **AC-1** The regression test lists every dialog component (a component that injects `MatDialogRef` or
  `MAT_DIALOG_DATA`) and finds a handle in each template. (FR-1, FR-2, FR-8)
- **AC-2** In the built app, dialogs of each kind (titled property dialog, Settings, sign-in, confirm,
  view dialog at runtime, date range, scheduler confirm) move by their handle with the mouse. (FR-1, FR-2)
- **AC-3** The same dialogs move with touch input (CDP touch events); the page does not scroll. (FR-4)
- **AC-4** Pressing the close icon of a titled dialog closes it and does not move it; pressing a field
  in the dialog content does not move it. (FR-2, FR-3)
- **AC-5** A drag far past each edge leaves at least 48 px of the handle on screen; after shrinking the
  window the moved dialog is back inside. (FR-5)
- **AC-6** A dialog opens at its usual place; after moving dialog A, dialog B opens at its usual place.
  (FR-7)
- **AC-7** Unit tests cover the handle rules and the clamping. (FR-3, FR-5)
- **AC-8** A press on the container frame moves the dialog; a press on the dialog's content area (between
  fields) does not. (FR-2)
