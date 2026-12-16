/**
 * bSCADA: spec 027 (docs/specs/027-percentage-sizing, ADR-004), Size section of the editor's side panel:
 * width, height, left and top of a control in px (as drawn) or in percent of the space where the view is shown.
 */
import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { GaugeSizing, SizeUnit } from '../../_models/hmi';
import { Area, Rect, SIZING_DIMENSIONS, SizingDimension, normalizeSizing, sizingErrors } from '../../_helpers/control-sizing';

interface SizingRow {
    dim: SizingDimension;
    unit: SizeUnit;
    value: number;
    min: number;
    max: number;
    /** width/height have min and max */
    bounds: boolean;
}

@Component({
    selector: 'app-control-sizing',
    templateUrl: './control-sizing.component.html',
    styleUrls: ['./control-sizing.component.scss']
})
export class ControlSizingComponent implements OnChanges {

    @Input() sizing: GaugeSizing;
    /** rectangle of the control on the canvas (the view's designed size) */
    @Input() rect: Rect;
    /** the view's designed size */
    @Input() designed: Area;
    @Input() autoResize = false;
    /** rotated or skewed control */
    @Input() disabled = false;
    @Output() changed = new EventEmitter<GaugeSizing | null>();

    rows: SizingRow[] = [];
    errors: string[] = [];

    ngOnChanges() {
        this.rows = SIZING_DIMENSIONS.map(dim => {
            const size = this.sizing?.[dim];
            const percent = size?.unit === '%';
            return {
                dim,
                unit: percent ? '%' : 'px',
                value: percent ? size.value : null,
                min: percent && size.min !== undefined ? size.min : null,
                max: percent && size.max !== undefined ? size.max : null,
                bounds: dim === 'width' || dim === 'height',
            };
        });
        this.errors = [];
    }

    /** pixels of a dimension on the canvas */
    pixels(row: SizingRow): number {
        if (!this.rect) {
            return null;
        }
        const value = { width: this.rect.width, height: this.rect.height, left: this.rect.x, top: this.rect.y }[row.dim];
        return Math.round(value * 100) / 100;
    }

    onUnit(row: SizingRow) {
        if (row.unit === '%' && (row.value === null || row.value === undefined)) {
            // start at the pixels drawn, in percent of the designed size
            const total = (row.dim === 'width' || row.dim === 'left') ? this.designed?.width : this.designed?.height;
            const pixels = this.pixels(row);
            row.value = total > 0 && pixels !== null ? Math.round(pixels / total * 10000) / 100 : 100;
            const min = row.dim === 'width' || row.dim === 'height' ? 1 : 0;
            row.value = Math.min(100, Math.max(min, row.value));
        }
        this.emit();
    }

    emit() {
        const sizing: GaugeSizing = {};
        this.rows.filter(row => row.unit === '%').forEach(row => {
            sizing[row.dim] = { unit: '%', value: this.toNumber(row.value) };
            if (row.bounds) {
                const min = this.toNumber(row.min);
                const max = this.toNumber(row.max);
                if (min !== null) {
                    sizing[row.dim].min = min;
                }
                if (max !== null) {
                    sizing[row.dim].max = max;
                }
            }
        });
        this.errors = sizingErrors(sizing);
        if (this.errors.length) {
            return;
        }
        this.changed.emit(normalizeSizing(sizing));
    }

    hasError(row: SizingRow, field: string): boolean {
        return this.errors.includes(`${row.dim}.${field}`) || (field !== 'value' && this.errors.includes(`${row.dim}.minmax`));
    }

    private toNumber(value: any): number {
        if (value === null || value === undefined || value === '') {
            return null;
        }
        const number = Number(value);
        return Number.isFinite(number) ? number : NaN;
    }
}
