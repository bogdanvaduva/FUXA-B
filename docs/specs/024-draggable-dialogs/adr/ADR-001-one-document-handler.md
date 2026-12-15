# ADR-001 — One document-level handler instead of a directive per template

Status: Accepted 2026-12-15.

## Context

The `mat-dialog-draggable` directive must be written on every title and declared in the module of every
dialog; six titles miss it, and every new dialog has to remember it. Alternatives: add the attribute to
the missing templates (keeps the mouse-only code and the gap for future dialogs), use the CDK `cdkDrag`
on each title (same per-template problem, plus `cdkDragRootElement` and a module import), or one
listener on the document.

## Decision

A root service listens to `pointerdown` on the document (capture phase, outside the Angular zone). When
the press is on a handle inside a dialog container, it finds the `MatDialogRef` whose `id` is the
container's `id` (`MatDialog.openDialogs`) and moves it with `updatePosition({ left, top })`. The
directive is removed; its attribute stays as a handle marker.

## Consequences

Every current and future dialog with a title is draggable; no module needs a declaration; templates
shared with upstream FUXA are untouched. Dialogs opened by another `MatDialog` instance than the root one
would not be found: there is none today (no lazy modules), and the test of AC-2 covers it.
