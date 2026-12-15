import { Inject, Injectable, NgZone } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { clampPosition, DIALOG_CONTAINER, findHandle } from '../_helpers/dialog-drag';

/**
 * Moves every dialog by its title, header, close bar or container frame, with mouse, touch or pen,
 * and keeps it on screen (docs/specs/024-draggable-dialogs). One listener on the document, so a
 * dialog needs no attribute and no module declaration.
 */
@Injectable({
    providedIn: 'root'
})
export class DialogDragService {

    private started = false;
    private moved = new WeakSet<MatDialogRef<any>>();
    private drag: { ref: MatDialogRef<any>; pane: HTMLElement; pointerId: number; x: number; y: number; left: number; top: number; width: number; height: number } | null = null;

    private readonly onDown = (event: PointerEvent) => this.pointerDown(event);
    private readonly onMove = (event: PointerEvent) => this.pointerMove(event);
    private readonly onUp = (event: PointerEvent) => this.pointerUp(event);
    private readonly onResize = () => this.keepOnScreen();

    constructor(
        private dialog: MatDialog,
        private zone: NgZone,
        @Inject(DOCUMENT) private document: Document
    ) { }

    start() {
        if (this.started) {
            return;
        }
        this.started = true;
        this.zone.runOutsideAngular(() => {
            this.document.addEventListener('pointerdown', this.onDown, true);
            this.document.defaultView?.addEventListener('resize', this.onResize);
        });
    }

    stop() {
        this.started = false;
        this.endDrag();
        this.document.removeEventListener('pointerdown', this.onDown, true);
        this.document.defaultView?.removeEventListener('resize', this.onResize);
    }

    private pointerDown(event: PointerEvent) {
        if (this.drag || !event.isPrimary || event.button !== 0) {
            return;
        }
        const handle = findHandle(event.target as any) as unknown as HTMLElement;
        const container = handle?.closest(DIALOG_CONTAINER) as HTMLElement;
        const ref = container && this.dialog.openDialogs.find(r => r.id === container.id);
        const pane = container?.closest('.cdk-overlay-pane') as HTMLElement;
        if (!ref || !pane) {
            return;
        }
        event.preventDefault();
        const box = pane.getBoundingClientRect();
        this.drag = { ref, pane, pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: box.left, top: box.top, width: box.width, height: box.height };
        this.document.addEventListener('pointermove', this.onMove, true);
        this.document.addEventListener('pointerup', this.onUp, true);
        this.document.addEventListener('pointercancel', this.onUp, true);
    }

    private pointerMove(event: PointerEvent) {
        const drag = this.drag;
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }
        event.preventDefault();
        const view = this.document.documentElement;
        const position = clampPosition({
            left: drag.left + event.clientX - drag.x,
            top: drag.top + event.clientY - drag.y,
            width: drag.width,
            height: drag.height
        }, view.clientWidth, view.clientHeight);
        drag.ref.updatePosition({ left: position.left + 'px', top: position.top + 'px' });
        this.moved.add(drag.ref);
    }

    private pointerUp(event: PointerEvent) {
        if (this.drag && event.pointerId === this.drag.pointerId) {
            this.endDrag();
        }
    }

    private endDrag() {
        this.drag = null;
        this.document.removeEventListener('pointermove', this.onMove, true);
        this.document.removeEventListener('pointerup', this.onUp, true);
        this.document.removeEventListener('pointercancel', this.onUp, true);
    }

    /** After the window changed size, bring moved dialogs back inside. */
    private keepOnScreen() {
        const view = this.document.documentElement;
        for (const ref of this.dialog.openDialogs) {
            if (!this.moved.has(ref)) {
                continue;
            }
            const container = this.document.getElementById(ref.id);
            const pane = container?.closest('.cdk-overlay-pane');
            if (!pane) {
                continue;
            }
            const box = pane.getBoundingClientRect();
            const position = clampPosition(box, view.clientWidth, view.clientHeight);
            if (position.left !== box.left || position.top !== box.top) {
                ref.updatePosition({ left: position.left + 'px', top: position.top + 'px' });
            }
        }
    }
}
