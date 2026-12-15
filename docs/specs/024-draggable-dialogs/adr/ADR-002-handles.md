# ADR-002 — What can be held

Status: Accepted 2026-12-15.

## Context

Dragging by any point of a dialog would fight with fields, drawings, sliders, video and the controls of a
runtime view. Four dialogs have no title.

## Decision

Handles, inside a `mat-dialog-container`: `[mat-dialog-title]`, `.mat-mdc-dialog-title`,
`[mat-dialog-draggable]`, `.dialog-header`, `.dialog-modal-close` (the close bar of the view and webcam
dialogs) and `.dialog-drag-handle` (new, a thin bar at the top of the date range dialog). A press on a
control inside a handle (`button`, `a[href]`, `input`, `textarea`, `select`, `mat-select`, `mat-icon`,
`.material-icons`, `[contenteditable]`, anything with `role="button"`) is ignored. The webcam dialog
loses its whole-body drag: the attribute moves from the body to the close bar.

The dialog container itself is also a handle, but only where the press lands on its own frame: the
`mat-dialog-container` element, its inner `.mdc-dialog__container`, the `.mat-mdc-dialog-surface` and the
dialog component's host `.mat-mdc-dialog-component-host` (the event target is one of these elements
itself, never something inside the dialog component). Material's surface has no padding, so the host
covers it: in Chromium the only uncovered frame is the host's own edge (e.g. the gap below the Settings
dialog's buttons), found during TASK-001. A press on
the dialog's content, even on an empty area between fields, never moves it (project owner: "never by
its content").

## Consequences

No dialog content moves the dialog. The view dialog at runtime keeps its look: its close bar already
exists, it only gets the move cursor.
