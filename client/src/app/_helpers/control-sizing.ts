/**
 * bSCADA: spec 027 (docs/specs/027-percentage-sizing), rules of the controls sized in percent of the space
 * where the view is shown. Pure functions: used by the runtime layout (view-sizing-layout.ts) and the editor.
 */
import type { GaugeSizing, SizeValue } from '../_models/hmi';

export interface Rect { x: number; y: number; width: number; height: number; }
export interface Area { width: number; height: number; }
export interface Matrix { a: number; b: number; c: number; d: number; e: number; f: number; }

export type SizingDimension = 'width' | 'height' | 'left' | 'top';
export const SIZING_DIMENSIONS: SizingDimension[] = ['width', 'height', 'left', 'top'];

/** controls whose content is a page element (FR-1): repeater, table, chart, graph, iframe, image, video, scheduler, recipe, panel */
export const SIZABLE_TYPES: string[] = [
    'svg-ext-own_ctrl-repeat',
    'svg-ext-own_ctrl-table',
    'svg-ext-html_chart',
    'svg-ext-html_graph',
    'svg-ext-own_ctrl-iframe',
    'svg-ext-own_ctrl-image',
    'svg-ext-own_ctrl-video',
    'svg-ext-own_ctrl-scheduler',
    'svg-ext-own_ctrl-recipe',
    'svg-ext-own_ctrl-panel',
];

export const SIZING_RANGES = {
    percent: { width: [1, 100], height: [1, 100], left: [0, 100], top: [0, 100] } as { [dim in SizingDimension]: [number, number] },
    px: [0, 100000] as [number, number],
};

export function isSizable(type: string): boolean {
    return typeof type === 'string' && SIZABLE_TYPES.some(prefix => type.startsWith(prefix));
}

const isNumber = (value: any) => typeof value === 'number' && Number.isFinite(value);
const isBound = (dim: SizingDimension) => dim === 'width' || dim === 'height';
const round = (value: number, decimals = 2) => {
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
};
const inRange = (value: any, [min, max]: [number, number]) => isNumber(value) && value >= min && value <= max;

/** keys of the invalid fields of a percent dimension ('width.value', 'width.min', 'width.max', 'width.minmax') */
function dimensionErrors(dim: SizingDimension, size: SizeValue): string[] {
    const errors = [];
    if (!size || size.unit !== '%') {
        return errors;
    }
    if (!inRange(size.value, SIZING_RANGES.percent[dim])) {
        errors.push(`${dim}.value`);
    }
    if (isBound(dim)) {
        const hasMin = size.min !== undefined && size.min !== null;
        const hasMax = size.max !== undefined && size.max !== null;
        if (hasMin && !inRange(size.min, SIZING_RANGES.px)) {
            errors.push(`${dim}.min`);
        }
        if (hasMax && !inRange(size.max, SIZING_RANGES.px)) {
            errors.push(`${dim}.max`);
        }
        if (hasMin && hasMax && isNumber(size.min) && isNumber(size.max) && size.min > size.max) {
            errors.push(`${dim}.minmax`);
        }
    }
    return errors;
}

export function sizingErrors(sizing: GaugeSizing): string[] {
    if (!sizing || typeof sizing !== 'object') {
        return [];
    }
    return SIZING_DIMENSIONS.reduce((errors, dim) => errors.concat(dimensionErrors(dim, sizing[dim])), []);
}

/** the valid percent dimensions of a sizing, null when none is left (a px dimension is the SVG's pixels) */
export function normalizeSizing(sizing: any): GaugeSizing | null {
    if (!sizing || typeof sizing !== 'object') {
        return null;
    }
    const result: GaugeSizing = {};
    SIZING_DIMENSIONS.forEach(dim => {
        const size = sizing[dim];
        if (!size || size.unit !== '%' || dimensionErrors(dim, size).length) {
            return;
        }
        const value: SizeValue = { unit: '%', value: round(size.value) };
        if (isBound(dim)) {
            if (isNumber(size.min)) {
                value.min = size.min;
            }
            if (isNumber(size.max)) {
                value.max = size.max;
            }
        }
        result[dim] = value;
    });
    return Object.keys(result).length ? result : null;
}

export function hasPercent(sizing: GaugeSizing): boolean {
    return !!normalizeSizing(sizing);
}

function resolveSize(size: SizeValue, area: number, designed: number): number {
    if (size?.unit !== '%' || !isNumber(size.value)) {
        return designed;
    }
    let value = area * size.value / 100;
    if (isNumber(size.min)) {
        value = Math.max(value, size.min);
    }
    if (isNumber(size.max)) {
        value = Math.min(value, size.max);
    }
    return round(value);
}

function resolvePosition(size: SizeValue, area: number, designed: number): number {
    if (size?.unit !== '%' || !isNumber(size.value)) {
        return designed;
    }
    return round(area * size.value / 100);
}

/** the rectangle of a control in the area: percent dimensions resolved, px dimensions as designed */
export function resolveRect(sizing: GaugeSizing, designed: Rect, area: Area): Rect {
    return {
        x: resolvePosition(sizing?.left, area.width, designed.x),
        y: resolvePosition(sizing?.top, area.height, designed.y),
        width: resolveSize(sizing?.width, area.width, designed.width),
        height: resolveSize(sizing?.height, area.height, designed.height),
    };
}

/**
 * editor: the percentages after a change of the pixels on the canvas (mouse resize, move, undo).
 * A percent dimension whose pixels still match its stored value (also when clamped by min/max) keeps the value.
 */
export function syncSizing(sizing: GaugeSizing, current: Rect, designedArea: Area): GaugeSizing {
    if (!sizing) {
        return sizing;
    }
    const expected = resolveRect(sizing, current, designedArea);
    const result: GaugeSizing = JSON.parse(JSON.stringify(sizing));
    const pairs: [SizingDimension, keyof Rect, number][] = [
        ['width', 'width', designedArea.width], ['height', 'height', designedArea.height],
        ['left', 'x', designedArea.width], ['top', 'y', designedArea.height]
    ];
    pairs.forEach(([dim, key, total]) => {
        const size = result[dim];
        if (size?.unit !== '%' || !(total > 0) || Math.abs(expected[key] - current[key]) <= 0.5) {
            return;
        }
        const [min, max] = SIZING_RANGES.percent[dim];
        size.value = round(Math.min(max, Math.max(min, current[key] / total * 100)));
    });
    return result;
}

/** true when the matrix only moves (no rotation, skew or scale) */
export function isTranslation(m: Matrix): boolean {
    const eps = 1e-6;
    return !!m && Math.abs(m.a - 1) < eps && Math.abs(m.d - 1) < eps && Math.abs(m.b) < eps && Math.abs(m.c) < eps;
}

/** size of the view: the area, at least the fixed elements and every resolved control */
export function contentExtent(area: Area, fixed: Area, rects: Rect[]): Area {
    let width = Math.max(area.width, fixed?.width || 0);
    let height = Math.max(area.height, fixed?.height || 0);
    (rects || []).forEach(rect => {
        width = Math.max(width, rect.x + rect.width);
        height = Math.max(height, rect.y + rect.height);
    });
    return { width: Math.ceil(width - 0.01), height: Math.ceil(height - 0.01) };
}
