// Rules of the dialog drag (docs/specs/024-draggable-dialogs): what a press may hold, and where a dialog
// may go. No Angular and no DOM globals, so that `node --test` can load it.

/** A dialog's container. */
export const DIALOG_CONTAINER = '.mat-mdc-dialog-container, mat-dialog-container';

/**
 * The container's frame: a press on one of these elements themselves, never on something inside the dialog
 * component. The surface has no padding, so in practice the uncovered edge of the component host is the frame.
 */
export const DIALOG_FRAME = '.mat-mdc-dialog-container, mat-dialog-container, .mdc-dialog__container, ' +
    '.mat-mdc-dialog-surface, .mat-mdc-dialog-component-host';

/** What can be held inside a dialog (ADR-002). */
export const DRAG_HANDLES = '[mat-dialog-title], [matDialogTitle], .mat-mdc-dialog-title, [mat-dialog-draggable], ' +
    '.dialog-header, .dialog-modal-close, .dialog-drag-handle';

/** Controls inside a handle that keep their own job. */
export const DRAG_IGNORE = 'button, a[href], input, textarea, select, mat-select, mat-icon, ' +
    '.material-icons, [contenteditable], [role="button"]';

/** Pixels of a dialog that always stay on screen (ADR-003). */
export const KEEP_VISIBLE = 48;

export interface DragElement {
    matches(selector: string): boolean;
    closest(selector: string): DragElement | null;
    contains(other: DragElement): boolean;
}

/** The element to hold for a press on `target`, or null when the press must not move a dialog. */
export function findHandle(target: DragElement | null): DragElement | null {
    if (!target || typeof target.closest !== 'function') {
        return null;
    }
    if (target.matches(DIALOG_FRAME)) {
        return target.closest(DIALOG_CONTAINER) ? target : null;
    }
    const handle = target.closest(DRAG_HANDLES);
    if (!handle || !handle.closest(DIALOG_CONTAINER)) {
        return null;
    }
    const control = target.closest(DRAG_IGNORE);
    if (control && control !== handle && handle.contains(control)) {
        return null;
    }
    return handle;
}

export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** Left/top for a dialog box so that it stays reachable in a viewWidth × viewHeight window. */
export function clampPosition(box: Box, viewWidth: number, viewHeight: number, keep = KEEP_VISIBLE): { left: number; top: number } {
    const between = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));
    return {
        left: between(box.left, Math.min(0, keep - box.width), viewWidth - keep),
        top: between(box.top, 0, viewHeight - keep)
    };
}
