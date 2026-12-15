# Tasks 024

Design: [design.md](design.md). Status: **implemented and verified** 2026-12-15 (see [verify-report.md](verify-report.md)).

| Task | Status | Commit |
|---|---|---|
| TASK-001 | Done | `a5dfe23c`, `c4b7fff4`, Build `401fb95d` |
| TASK-002 | Done | docs commit |

## TASK-001 Document-level drag for every dialog (FR-1 … FR-9; AC-1 … AC-7)

Helper, service, `AppComponent` start, styles, the date range handle, the webcam handle, directive
removed; unit tests; then the Build commit after the Chromium check.

- **Given** every dialog component template, **then** each contains a handle (AC-1).
- **Given** a press on a title and a move of (100, 50), **then** the dialog moved by (100, 50), with mouse
  and with touch, and the page did not scroll (AC-2, AC-3).
- **Given** a press on the close icon of a title or on a field, **then** the dialog did not move, and
  the close icon closed it (AC-4).
- **Given** a drag 5000 px past each edge, **then** at least 48 px stays on screen; **given** a smaller
  window after a move, **then** the dialog is back inside (AC-5).
- **Given** a press on the container frame, **then** the dialog moves; on an empty area of its content,
  **then** it does not (AC-8).
- **Given** dialog A was moved and closed, **when** dialog B opens, **then** it is at its usual place
  (AC-6).

## TASK-002 Docs and verify

CHANGELOG (Unreleased), the editor docs page that describes dialogs, Known limitations if one remains,
AGENTS notes, `verify-report.md`.
