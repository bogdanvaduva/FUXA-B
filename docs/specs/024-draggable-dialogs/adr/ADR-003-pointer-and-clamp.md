# ADR-003 — Pointer events and a dialog that stays on screen

Status: Accepted 2026-12-15.

## Decision

- Pointer events (`pointerdown`/`move`/`up`/`cancel`) for mouse, touch and pen; only the primary button
  and the first pointer start a drag. Handles get `touch-action: none` so the browser does not scroll.
- During a drag and on window resize, the position is clamped so that at least 48 px of the dialog's
  width stays on screen horizontally, its top is never above 0 and never lower than 48 px above the
  bottom (the handle is at the top). A dialog wider or taller than the window keeps its top-left
  reachable.
- No position is remembered: a dialog opens where it does today.
