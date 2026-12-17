'use strict';

// spec 029 TASK-002: rows of a Repeater data line -> the series of a chart in a PDF report

const assert = require('node:assert/strict');
const rows = require('../../runtime/project/report-chart-rows');

describe('Report chart rows (spec 029)', function () {

    it('times: ms, seconds, local text, ISO, numeric text and Date are the same instant; others null', function () {
        const ms = new Date(2026, 11, 1, 8, 30, 0).getTime();
        assert.equal(rows.parseTime(ms), ms);
        assert.equal(rows.parseTime(ms / 1000), ms);
        assert.equal(rows.parseTime('2026-12-01 08:30:00'), ms);
        assert.equal(rows.parseTime('2026-12-01T08:30'), ms);
        assert.equal(rows.parseTime(new Date(ms).toISOString()), ms);
        assert.equal(rows.parseTime(String(ms)), ms);
        assert.equal(rows.parseTime(new Date(ms)), ms);
        [null, undefined, '', 'soon', {}, NaN].forEach(v => assert.equal(rows.parseTime(v), null, String(v)));
    });

    it('numbers: numbers and numeric text, else null', function () {
        assert.equal(rows.parseNumber(2.5), 2.5);
        assert.equal(rows.parseNumber(' 7 '), 7);
        [null, '', 'x', NaN, Infinity, {}, true].forEach(v => assert.equal(rows.parseNumber(v), null, String(v)));
    });

    it('one series per value column, with its label, color, fill and y-axis; skipped rows counted', function () {
        const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'hour', values: [
            { column: 'avg', label: 'Average', color: '#111111', yaxis: 2 },
            { column: 'max', fill: '#ff000033', yaxis: 9 }
        ] };
        const result = rows.toChartSeries([
            { hour: 3600, avg: '1.5', max: 2 },
            { hour: 'later', avg: 1, max: 1 },
            { hour: 7200, avg: 'n/a', max: null },
            { hour: 10800, avg: 3 }
        ], source);
        assert.deepEqual(result.series, [
            { id: 'avg', label: 'Average', column: 'avg', color: '#111111', fill: undefined, yaxis: 2 },
            { id: 'max', label: 'max', column: 'max', color: rows.PALETTE[1], fill: '#ff000033', yaxis: 4 }
        ]);
        assert.deepEqual(result.points, [[{ x: 3600000, y: 1.5 }, { x: 10800000, y: 3 }], [{ x: 3600000, y: 2 }]]);
        assert.equal(result.skipped, 2);
    });

    it('a series column: one series per value in row order, the column color on the first only', function () {
        const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 't', series: 'pump', values: [{ column: 'm3', color: '#123456' }] };
        const result = rows.toChartSeries([
            { t: 1, pump: 'P2', m3: 5 }, { t: 1, pump: 'P1', m3: 4 }, { t: 2, pump: 'P2', m3: 6 }
        ], source);
        assert.deepEqual(result.series.map(s => [s.id, s.label, s.color]), [['P2|m3', 'P2', '#123456'], ['P1|m3', 'P1', rows.PALETTE[1]]]);
        assert.deepEqual(result.points, [[{ x: 1000, y: 5 }, { x: 2000, y: 6 }], [{ x: 1000, y: 4 }]]);
    });

    it('isSource as the client', function () {
        assert.equal(rows.isSource({ type: 'repeater', repeater: 'r', line: 'l', values: [{ column: 'a' }] }), true);
        assert.equal(rows.isSource({ type: 'repeater', repeater: 'r', line: 'l', values: [] }), false);
        assert.equal(rows.isSource(null), false);
    });
});
