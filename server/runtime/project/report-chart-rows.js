'use strict';

/**
 * bSCADA: rows of a Repeater data line -> the series of a chart drawn in a PDF report (spec 029, ADR-002).
 * The same rules as the client's _helpers/report-rows.ts toChartData (time parsing, numbers, series pivot,
 * colors, y-axis, rows left out): change both together, client/test/report-chart-rows-parity.test.cjs compares
 * them. x is in milliseconds here (seconds in the client). No dependencies.
 */

const PALETTE = ['#4484ef', '#ef0909', '#00b050', '#ffd04a', '#7030a0', '#a5a5a5', '#c0504d', '#000000'];
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;

/** a time in milliseconds: numbers below 1e11 are seconds; 'YYYY-MM-DD HH:MM:SS' is local time; null if none */
function parseTime(value) {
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
function parseNumber(value) {
    if (typeof value === 'number') {
        return isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value.trim());
        return isFinite(n) ? n : null;
    }
    return null;
}

/** as the client's isReportSource */
function isSource(source) {
    return !!source && source.type === 'repeater' && typeof source.repeater === 'string' && typeof source.line === 'string'
        && Array.isArray(source.values) && source.values.length > 0;
}

function _pad(value) {
    return String(value).padStart(2, '0');
}

function _localDateTime(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${_pad(d.getMonth() + 1)}-${_pad(d.getDate())} ${_pad(d.getHours())}:${_pad(d.getMinutes())}:${_pad(d.getSeconds())}`;
}

function _labelOf(column) {
    return column.label || column.column;
}

function _textOf(value) {
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'object' && typeof value.getTime === 'function') {
        return _localDateTime(value.getTime());
    }
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** the series of a source in the order of the rows: one per value column, or per (series value × value column) */
function _collectSeries(rows, source, palette) {
    const list = [];
    const byId = new Map();
    const add = (id, label, column, first) => {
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
        source.values.forEach(column => add(column.column, _labelOf(column), column, true));
        return { list, byId };
    }
    const seen = new Set();
    rows.forEach(row => {
        const name = _textOf(row?.[source.series]);
        source.values.forEach(column => {
            const first = !seen.has(column.column);
            seen.add(column.column);
            add(`${name}|${column.column}`, source.values.length === 1 ? name : `${name} ${_labelOf(column)}`, column, first);
        });
    });
    return { list, byId };
}

/**
 * Rows -> { series, points, skipped }: points[i] = [{ x: ms, y }] of series[i]; rows without a time or without
 * any number are counted in skipped
 */
function toChartSeries(rows, source, palette) {
    palette = palette || PALETTE;
    rows = Array.isArray(rows) ? rows : [];
    const { list, byId } = _collectSeries(rows, source, palette);
    const points = list.map(() => []);
    let skipped = 0;
    rows.forEach(row => {
        const ms = parseTime(row?.[source.axis]);
        if (ms === null) {
            skipped++;
            return;
        }
        const prefix = source.series ? `${_textOf(row?.[source.series])}|` : '';
        let drawn = 0;
        source.values.forEach(column => {
            const y = parseNumber(row?.[column.column]);
            const index = byId.get(prefix + column.column);
            if (y !== null && index !== undefined) {
                points[index].push({ x: ms, y });
                drawn++;
            }
        });
        if (!drawn) {
            skipped++;
        }
    });
    return { series: list, points, skipped };
}

module.exports = {
    PALETTE,
    parseTime,
    parseNumber,
    isSource,
    toChartSeries
};
