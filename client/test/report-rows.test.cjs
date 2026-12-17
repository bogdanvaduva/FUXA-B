// spec 028 TASK-005: rows of a Repeater data line -> the data of a Chart or Graph (_helpers/report-rows.ts),
// the source model, and the parameter/URL rules shared with the server (runtime/project/report-params.js)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

function load(relative) {
    const filename = path.join(__dirname, '../src/app', relative);
    const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
    });
    assert.equal(diagnostics.length, 0);
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: () => ({}), Date, Number, String, JSON, Math, Map, Set, Array, Object, isFinite, encodeURIComponent }, { filename });
    return exports;
}

const rows = load('_helpers/report-rows.ts');
const model = load('_models/report-source.ts');
const server = require('../../server/runtime/project/report-params.js');
const plain = value => JSON.parse(JSON.stringify(value));

test('times: ms, seconds, local text, ISO and numeric text are the same instant; others null', () => {
    const ms = new Date(2026, 11, 1, 8, 30, 0).getTime();
    assert.equal(rows.parseTime(ms), ms);
    assert.equal(rows.parseTime(ms / 1000), ms);
    assert.equal(rows.parseTime('2026-12-01 08:30:00'), ms);
    assert.equal(rows.parseTime('2026-12-01T08:30'), ms);
    assert.equal(rows.parseTime(new Date(ms).toISOString()), ms);
    assert.equal(rows.parseTime(String(ms)), ms);
    assert.equal(rows.parseTime(new Date(ms)), ms);
    assert.equal(rows.parseTime('2026-12-01'), new Date(2026, 11, 1).getTime());
    [null, undefined, '', 'soon', {}, NaN].forEach(v => assert.equal(rows.parseTime(v), null, String(v)));
});

test('chart: one line per value column, x in seconds, rows without time or number skipped', () => {
    const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'dt', values: [{ column: 'pressure', label: 'PR', color: '#111', yaxis: 2 }, { column: 'flow' }] };
    const data = rows.toChartData([
        { dt: 1000, pressure: 1.5, flow: '10' },
        { dt: 2000, pressure: 'n/a', flow: 11 },
        { dt: null, pressure: 1, flow: 1 },
        { dt: 3000, pressure: 'x', flow: null }
    ], source);
    assert.deepEqual(plain(data.series), [
        { id: 'pressure', label: 'PR', column: 'pressure', color: '#111', yaxis: 2 },
        { id: 'flow', label: 'flow', column: 'flow', color: rows.REPORT_PALETTE[1], yaxis: 1 }
    ]);
    // 1000 and 2000 are below 1e11: seconds
    assert.deepEqual(plain(data.lines), [{ x: [1000], y: [1.5] }, { x: [1000, 2000], y: [10, 11] }]);
    assert.equal(data.skipped, 2);
});

test('chart: a series column gives one line per value, in the order of the rows', () => {
    const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'dt', series: 'pump', values: [{ column: 'pr', color: '#123' }] };
    const data = rows.toChartData([{ dt: 1, pump: 'P2', pr: 3 }, { dt: 1, pump: 'P1', pr: 4 }, { dt: 2, pump: 'P2', pr: 5 }], source);
    assert.deepEqual(plain(data.series.map(s => [s.id, s.label, s.color])), [['P2|pr', 'P2', '#123'], ['P1|pr', 'P1', rows.REPORT_PALETTE[1]]]);
    assert.deepEqual(plain(data.lines), [{ x: [1, 2], y: [3, 5] }, { x: [1], y: [4] }]);
});

test('bar graph: one bar per row in row order with its label (AC-2)', () => {
    const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'day', values: [{ column: 'm3', label: 'm³', color: '#1f77b4', fill: '#1f77b480' }] };
    const data = rows.toGraphData([{ day: '2026-12-02', m3: 7 }, { day: '2026-12-01', m3: '5' }, { day: '2026-12-03', m3: 'x' }], source, false);
    assert.deepEqual(plain(data.labels), ['2026-12-02', '2026-12-01']);
    assert.deepEqual(plain(data.datasets), [{ label: 'm³', data: [7, 5], color: '#1f77b4', fill: '#1f77b480' }]);
    assert.equal(data.skipped, 1);
});

test('bar graph: a series column gives a group per day and a bar per pump, null where missing (AC-3)', () => {
    const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'day', series: 'pump', values: [{ column: 'm3' }] };
    const data = rows.toGraphData([
        { day: 'd1', pump: 'P1', m3: 1 }, { day: 'd1', pump: 'P2', m3: 2 }, { day: 'd2', pump: 'P2', m3: 3 }
    ], source, false);
    assert.deepEqual(plain(data.labels), ['d1', 'd2']);
    assert.deepEqual(plain(data.datasets.map(d => [d.label, d.data])), [['P1', [1, null]], ['P2', [2, 3]]]);
});

test('pie: one slice per row from the first value column, a color per slice', () => {
    const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'area', series: 'ignored', values: [{ column: 'n' }, { column: 'other' }] };
    const data = rows.toGraphData([{ area: 'A', n: 2 }, { area: 'B', n: 3 }, { area: 'C', n: 'x' }], source, true);
    assert.deepEqual(plain(data.labels), ['A', 'B']);
    assert.equal(data.datasets.length, 1);
    assert.deepEqual(plain(data.datasets[0].data), [2, 3]);
    assert.deepEqual(plain(data.datasets[0].color), plain(rows.REPORT_PALETTE.slice(0, 2)));
    assert.equal(data.skipped, 1);
});

test('item parameters and URL substitution follow the server rules', () => {
    const item = { '@device': 'P 1&2', '@n': 3, '@tags': '{"PR":{"id":"t1"}}', '@list': [1], '@bad name': 1 };
    assert.deepEqual(plain(rows.itemParams(item)), server.itemValues(item));
    const values = rows.urlValues(1000, 2000, item);
    const url = 'https://u@h/x?f=@from_ms&t=@to&d=@device&id=@tags.PR.id&m=@missing';
    assert.equal(rows.substituteUrl(url, values), server.substituteUrl(url, Object.assign({}, server.itemValues(item), server.periodValues(1000, 2000, 'sqlite'))));
    assert.match(rows.substituteUrl(url, values), /f=1000&t=\d{4}-\d\d-\d\d%20\d\d%3A\d\d%3A\d\d&d=P%201%262&id=t1&m=$/);
});

test('CSV of the drawn chart data: time and one column per series', () => {
    const series = [{ id: 'a', label: 'A, kPa', color: '', yaxis: 1, column: 'a' }, { id: 'b', label: 'B', color: '', yaxis: 1, column: 'b' }];
    const t1 = new Date(2026, 11, 1, 0, 0, 0).getTime() / 1000;
    const csv = rows.toCsv(series, [{ x: [t1, t1 + 60], y: [1, 2] }, { x: [t1 + 60], y: [5] }]);
    assert.equal(csv, 'time,"A, kPa",B\r\n2026-12-01 00:00:00,1,\r\n2026-12-01 00:01:00,2,5\r\n');
});

test('source model: a valid source needs the data set, the line and a value column', () => {
    assert.equal(model.isReportSource({ type: 'repeater', repeater: 'r', line: 'l', axis: 'x', values: [{ column: 'v' }] }), true);
    assert.equal(model.isReportSource({ type: 'repeater', repeater: 'r', line: 'l', axis: 'x', values: [] }), false);
    assert.equal(model.isReportSource(undefined), false);
    assert.equal(model.REPORT_MIN_REFRESH_SEC, 10);
});

test('the Chart and Graph models have the optional source', () => {
    const chart = fs.readFileSync(path.join(__dirname, '../src/app/_models/chart.ts'), 'utf8');
    const graph = fs.readFileSync(path.join(__dirname, '../src/app/_models/graph.ts'), 'utf8');
    assert.match(chart, /source\?: ReportSource;/);
    assert.match(graph, /source\?: ReportSource;/);
});

test('editor: the columns of loaded rows; the source cleaned and checked before it is stored', () => {
    assert.deepEqual(plain(rows.columnsOf([{ day: 1, m3: 2 }, { day: 2, pump: 'P1' }, null, 'x'])), ['day', 'm3', 'pump']);
    assert.deepEqual(plain(rows.columnsOf(undefined)), []);

    const edited = {
        type: 'repeater', repeater: ' r1 ', line: 'l1', axis: ' day ', series: '  ', refreshSec: 3,
        values: [{ column: ' m3 ', label: ' Volume ', color: '#111', yaxis: 7 }, { column: '', label: 'empty' }]
    };
    const chart = rows.cleanReportSource(edited, true);
    assert.deepEqual(plain(chart.errors), []);
    assert.deepEqual(plain(chart.source), {
        type: 'repeater', repeater: 'r1', line: 'l1', axis: 'day', refreshSec: 10,
        values: [{ column: 'm3', label: 'Volume', color: '#111', yaxis: 1 }]
    });
    assert.equal(model.isReportSource(chart.source), true);
    const graph = rows.cleanReportSource({ ...edited, refreshSec: 0, series: 'pump' }, false);
    assert.equal(graph.source.values[0].yaxis, undefined, 'no y-axis for a graph');
    assert.equal(graph.source.refreshSec, undefined, '0: no timer');
    assert.equal(graph.source.series, 'pump');
    assert.deepEqual(plain(rows.cleanReportSource({ type: 'repeater', values: [] }, true).errors),
        ['report.source-error-line', 'report.source-error-axis', 'report.source-error-values']);
});
