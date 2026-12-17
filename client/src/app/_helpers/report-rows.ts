/**
 * bSCADA: rows of a Repeater data line -> the data a Chart or Graph draws (spec 028, design §2.2).
 * Pure functions, no Angular: tested with node (client/test/report-rows.test.cjs). The parameter and URL rules
 * are those of server/runtime/project/report-params.js: change both together. The chart rules (toChartData and
 * what it uses) are copied for the PDF reports in server/runtime/project/report-chart-rows.js (spec 029): change
 * both together, client/test/report-chart-rows-parity.test.cjs compares them.
 */
import type { ReportSource, ReportValueColumn } from '../_models/report-source';

/** the colors given in turn to the series (Utils.lineColor) */
export const REPORT_PALETTE = ['#4484ef', '#ef0909', '#00b050', '#ffd04a', '#7030a0', '#a5a5a5', '#c0504d', '#000000'];

export interface ReportSeries {
    id: string;
    label: string;
    color: string;
    fill?: string;
    yaxis: number;
    column: string;
}

export interface ReportChartData {
    series: ReportSeries[];
    /** per series: x in seconds (uPlot), y */
    lines: { x: number[]; y: number[] }[];
    skipped: number;
}

export interface ReportDataset {
    label: string;
    data: (number | null)[];
    color: string | string[];
    fill?: string | string[];
}

export interface ReportGraphData {
    labels: string[];
    datasets: ReportDataset[];
    skipped: number;
}

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const MAX_DEPTH = 3;

/** a time in milliseconds: numbers below 1e11 are seconds; 'YYYY-MM-DD HH:MM:SS' is local time; null if none */
export function parseTime(value: any): number | null {
    if (value === null || value === undefined || value === '') {
        return null;
    }
    if (typeof value === 'number') {
        return isFinite(value) ? (Math.abs(value) < 1e11 ? value * 1000 : value) : null;
    }
    if (typeof value === 'object' && typeof value.getTime === 'function') {
        const ms = value.getTime();
        return isFinite(ms) ? ms : null;
    }
    if (typeof value !== 'string') {
        return null;
    }
    const text = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) {
        return parseTime(Number(text));
    }
    const local = LOCAL_DATE.exec(text);
    if (local) {
        const [, y, mo, d, h, mi, s, ms] = local;
        const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h || 0), Number(mi || 0), Number(s || 0), Number((ms || '0').padEnd(3, '0')));
        return isFinite(date.getTime()) ? date.getTime() : null;
    }
    const parsed = Date.parse(text);
    return isFinite(parsed) ? parsed : null;
}

/** a finite number from a number or a numeric text, else null */
export function parseNumber(value: any): number | null {
    if (typeof value === 'number') {
        return isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value.trim());
        return isFinite(n) ? n : null;
    }
    return null;
}

function labelOf(column: ReportValueColumn): string {
    return column.label || column.column;
}

function textOf(value: any): string {
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'object' && typeof value.getTime === 'function') {
        return localDateTime(value.getTime());
    }
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/**
 * The series of a source in the order of the rows: one per value column, or per (series value × value column)
 */
function collectSeries(rows: any[], source: ReportSource, palette: string[]): { list: ReportSeries[]; byId: Map<string, number> } {
    const list: ReportSeries[] = [];
    const byId = new Map<string, number>();
    const add = (id: string, label: string, column: ReportValueColumn, first: boolean) => {
        if (byId.has(id)) {
            return;
        }
        byId.set(id, list.length);
        list.push({
            id, label, column: column.column,
            color: (first && column.color) ? column.color : palette[list.length % palette.length],
            fill: column.fill,
            yaxis: Math.min(4, Math.max(1, Number(column.yaxis) || 1))
        });
    };
    if (!source.series) {
        source.values.forEach(column => add(column.column, labelOf(column), column, true));
        return { list, byId };
    }
    const seen = new Set<string>();
    rows.forEach(row => {
        const name = textOf(row?.[source.series]);
        source.values.forEach(column => {
            const first = !seen.has(column.column);
            seen.add(column.column);
            add(`${name}|${column.column}`, source.values.length === 1 ? name : `${name} ${labelOf(column)}`, column, first);
        });
    });
    return { list, byId };
}

/**
 * Rows -> the lines of a Chart: x in seconds, rows without a time or without any number are counted in skipped
 */
export function toChartData(rows: any[], source: ReportSource, palette: string[] = REPORT_PALETTE): ReportChartData {
    rows = Array.isArray(rows) ? rows : [];
    const { list, byId } = collectSeries(rows, source, palette);
    const lines = list.map(() => ({ x: [] as number[], y: [] as number[] }));
    let skipped = 0;
    rows.forEach(row => {
        const ms = parseTime(row?.[source.axis]);
        if (ms === null) {
            skipped++;
            return;
        }
        const prefix = source.series ? `${textOf(row?.[source.series])}|` : '';
        let drawn = 0;
        source.values.forEach(column => {
            const y = parseNumber(row?.[column.column]);
            const index = byId.get(prefix + column.column);
            if (y !== null && index !== undefined) {
                lines[index].x.push(ms / 1000);
                lines[index].y.push(y);
                drawn++;
            }
        });
        if (!drawn) {
            skipped++;
        }
    });
    return { series: list, lines, skipped };
}

/**
 * Rows -> the labels and datasets of a bar Graph (one bar per row, or with a series column one group per axis
 * value with a bar per series value) or of a pie (one slice per row, the first value column)
 */
export function toGraphData(rows: any[], source: ReportSource, pie: boolean, palette: string[] = REPORT_PALETTE): ReportGraphData {
    rows = (Array.isArray(rows) ? rows : []).filter(row => row && typeof row === 'object');
    let skipped = 0;
    if (pie) {
        const column = source.values[0];
        const labels: string[] = [];
        const data: number[] = [];
        rows.forEach(row => {
            const value = parseNumber(row[column.column]);
            if (value === null || row[source.axis] === null || row[source.axis] === undefined) {
                skipped++;
                return;
            }
            labels.push(textOf(row[source.axis]));
            data.push(value);
        });
        const colors = labels.map((_, i) => (i === 0 && column.color) ? column.color : palette[i % palette.length]);
        return { labels, datasets: [{ label: labelOf(column), data, color: colors, fill: colors }], skipped };
    }
    if (!source.series) {
        const labels: string[] = [];
        const data = source.values.map(() => [] as (number | null)[]);
        rows.forEach(row => {
            const values = source.values.map(column => parseNumber(row[column.column]));
            if (row[source.axis] === null || row[source.axis] === undefined || values.every(v => v === null)) {
                skipped++;
                return;
            }
            labels.push(textOf(row[source.axis]));
            values.forEach((v, i) => data[i].push(v));
        });
        const datasets = source.values.map((column, i) => ({
            label: labelOf(column), data: data[i],
            color: column.color || palette[i % palette.length], fill: column.fill || column.color || palette[i % palette.length]
        }));
        return { labels, datasets, skipped };
    }
    const labels: string[] = [];
    const labelIndex = new Map<string, number>();
    const { list, byId } = collectSeries(rows, source, palette);
    const data = list.map(() => [] as (number | null)[]);
    rows.forEach(row => {
        if (row[source.axis] === null || row[source.axis] === undefined) {
            skipped++;
            return;
        }
        const label = textOf(row[source.axis]);
        if (!labelIndex.has(label)) {
            labelIndex.set(label, labels.length);
            labels.push(label);
        }
        const at = labelIndex.get(label);
        const prefix = `${textOf(row[source.series])}|`;
        let drawn = 0;
        source.values.forEach(column => {
            const value = parseNumber(row[column.column]);
            const index = byId.get(prefix + column.column);
            if (value !== null && index !== undefined) {
                data[index][at] = value;
                drawn++;
            }
        });
        if (!drawn) {
            skipped++;
        }
    });
    const datasets = list.map((series, i) => ({
        label: series.label,
        data: labels.map((_, at) => data[i][at] ?? null),
        color: series.color, fill: series.fill || series.color
    }));
    return { labels, datasets, skipped };
}

function putItem(out: Record<string, string | number | boolean>, name: string, value: any, depth: number) {
    if (!PARAM_NAME.test(name)) {
        return;
    }
    if (typeof value === 'string') {
        out[name] = value;
        if (depth < MAX_DEPTH && /^\s*\{/.test(value)) {
            try {
                const object = JSON.parse(value);
                if (object && typeof object === 'object' && !Array.isArray(object)) {
                    Object.keys(object).forEach(key => putItem(out, `${name}.${key}`, object[key], depth + 1));
                }
            } catch (err) { }
        }
    } else if ((typeof value === 'number' && isFinite(value)) || typeof value === 'boolean') {
        out[name] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value) && depth < MAX_DEPTH) {
        Object.keys(value).forEach(key => putItem(out, `${name}.${key}`, value[key], depth + 1));
    }
}

/** the item fields usable as parameters (same rule as the server's itemValues) */
export function itemParams(placeholderValues: Record<string, any> | null | undefined): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    if (!placeholderValues || typeof placeholderValues !== 'object' || Array.isArray(placeholderValues)) {
        return out;
    }
    Object.keys(placeholderValues).forEach(key => putItem(out, key.startsWith('@') ? key.substring(1) : key, placeholderValues[key], 0));
    return out;
}

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/** local date-time 'YYYY-MM-DD HH:MM:SS' */
export function localDateTime(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** the values of a URL line loaded by the browser: the period (local date-times and ms) over the item fields */
export function urlValues(from: number, to: number, item?: Record<string, any>): Record<string, string | number | boolean> {
    const values = itemParams(item);
    if (isFinite(from) && isFinite(to) && from <= to) {
        Object.assign(values, { from: localDateTime(from), to: localDateTime(to), from_ms: Math.floor(from), to_ms: Math.floor(to) });
    }
    return values;
}

/** the URL with every '@name' replaced by its value encoded as a query value (missing: empty) */
export function substituteUrl(url: string, values: Record<string, any>): string {
    values = values || {};
    return String(url || '').replace(/(^|[^A-Za-z0-9_@])@([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)/g, (match, before, name) => {
        const value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : null;
        return before + encodeURIComponent(value === null || value === undefined ? '' : String(value));
    });
}

function csvField(value: any): string {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** the drawn data of a Chart as CSV: time (local) and one column per series, one line per time */
export function toCsv(series: ReportSeries[], lines: { x: number[]; y: number[] }[]): string {
    const times = Array.from(new Set(([] as number[]).concat(...lines.map(line => line.x)))).sort((a, b) => a - b);
    const byTime = lines.map(line => {
        const map = new Map<number, number>();
        line.x.forEach((x, i) => map.set(x, line.y[i]));
        return map;
    });
    const out = [['time', ...series.map(s => s.label)].map(csvField).join(',')];
    times.forEach(t => out.push([localDateTime(t * 1000), ...byTime.map(map => map.get(t))].map(csvField).join(',')));
    return out.join('\r\n') + '\r\n';
}

/** the column names of loaded rows (in order of first appearance, at most `max`), offered in the editor */
export function columnsOf(rows: any[], max = 100): string[] {
    const names: string[] = [];
    (Array.isArray(rows) ? rows : []).slice(0, 50).forEach(row => {
        if (row && typeof row === 'object' && !Array.isArray(row)) {
            Object.keys(row).forEach(name => {
                if (names.length < max && !names.includes(name)) {
                    names.push(name);
                }
            });
        }
    });
    return names;
}

/** the minimum refresh interval in seconds (REPORT_MIN_REFRESH_SEC of the model) */
const MIN_REFRESH_SEC = 10;

/**
 * The source edited in the editor, cleaned (trimmed names, empty value rows dropped, y-axis 1-4 for a Chart only,
 * refresh 0 or at least 10 s) and its errors as translation keys (empty when it can be stored)
 */
export function cleanReportSource(source: ReportSource, chart: boolean): { source: ReportSource; errors: string[] } {
    const text = (value: any) => (value === null || value === undefined) ? '' : String(value).trim();
    const errors: string[] = [];
    const values: ReportValueColumn[] = (source?.values || []).filter(v => text(v?.column)).map(v => {
        const column: ReportValueColumn = { column: text(v.column) };
        if (text(v.label)) {
            column.label = text(v.label);
        }
        if (v.color) {
            column.color = v.color;
        }
        if (v.fill) {
            column.fill = v.fill;
        }
        if (chart) {
            const yaxis = Math.round(Number(v.yaxis));
            column.yaxis = yaxis >= 1 && yaxis <= 4 ? yaxis : 1;
        }
        return column;
    });
    const result: ReportSource = { type: 'repeater', repeater: text(source?.repeater), line: text(source?.line), axis: text(source?.axis), values };
    if (text(source?.series)) {
        result.series = text(source.series);
    }
    const refresh = Math.round(Number(source?.refreshSec) || 0);
    if (refresh > 0) {
        result.refreshSec = Math.max(MIN_REFRESH_SEC, refresh);
    }
    if (!result.repeater || !result.line) {
        errors.push('report.source-error-line');
    }
    if (!result.axis) {
        errors.push('report.source-error-axis');
    }
    if (!values.length) {
        errors.push('report.source-error-values');
    }
    return { source: result, errors };
}
