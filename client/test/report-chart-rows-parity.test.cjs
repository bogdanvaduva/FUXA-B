// spec 029 TASK-002 (ADR-002): the chart rules of the client (_helpers/report-rows.ts toChartData) and their copy
// for the PDF reports on the server (server/runtime/project/report-chart-rows.js) give the same series and points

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

const client = load('_helpers/report-rows.ts');
const model = load('_models/report-source.ts');
const server = require('../../server/runtime/project/report-chart-rows.js');
const plain = value => JSON.parse(JSON.stringify(value));

const t0 = new Date(2026, 11, 1, 8, 0, 0).getTime();
const ROWS = [
    { t: t0, site: 'A', avg: 1.25, max: '3', min: 0 },
    { t: t0 / 1000 + 3600, site: 'B', avg: '2', max: null, min: -1 },
    { t: '2026-12-01 10:00:00', site: 'A', avg: 'x', max: 4, min: 1 },
    { t: '2026-12-01T11:00:00.000Z', site: null, avg: 5 },
    { t: String(t0 + 4 * 3600000), site: { id: 1 }, avg: 6, max: 7 },
    { t: new Date(t0 + 5 * 3600000), site: new Date(t0), avg: 8 },
    { t: 'soon', site: 'A', avg: 1 },
    { t: t0 + 6 * 3600000, site: 'B', avg: 'n/a', max: 'n/a' },
    null,
    { site: 'A', avg: 1 }
];
const SOURCES = [
    { type: 'repeater', repeater: 'r', line: 'l', axis: 't', values: [{ column: 'avg', label: 'Average', color: '#123456', yaxis: 1 }] },
    { type: 'repeater', repeater: 'r', line: 'l', axis: 't', values: [
        { column: 'avg', label: 'Average' }, { column: 'max', color: '#ff0000', fill: '#ff000022', yaxis: 2 }, { column: 'min', yaxis: 7 }] },
    { type: 'repeater', repeater: 'r', line: 'l', axis: 't', series: 'site', values: [{ column: 'avg', color: '#00ff00' }] },
    { type: 'repeater', repeater: 'r', line: 'l', axis: 't', series: 'site', values: [{ column: 'avg', label: 'Avg' }, { column: 'max', yaxis: 3 }] }
];

test('the server copy gives the client series, points (x in ms) and skipped count', () => {
    SOURCES.forEach((source, n) => {
        const a = client.toChartData(ROWS, source);
        const b = server.toChartSeries(ROWS, source);
        assert.deepEqual(plain(b.series), plain(a.series), `series of source ${n}`);
        assert.deepEqual(plain(b.points.map(p => p.map(point => point.x))), plain(a.lines.map(l => l.x.map(x => x * 1000))), `x of source ${n}`);
        assert.deepEqual(plain(b.points.map(p => p.map(point => point.y))), plain(a.lines.map(l => l.y)), `y of source ${n}`);
        assert.equal(b.skipped, a.skipped, `skipped of source ${n}`);
    });
});

test('the same palette, time and number rules and source check', () => {
    assert.deepEqual(server.PALETTE, plain(client.REPORT_PALETTE));
    ['2026-12-01 08:30', '2026-12-01', 1765000000, '1765000000000', 'x', '', null, '2026-12-01T08:30:00Z'].forEach(v => {
        assert.equal(server.parseTime(v), client.parseTime(v), String(v));
    });
    [1, '2', ' 3.5 ', 'x', '', null, true, Infinity].forEach(v => assert.equal(server.parseNumber(v), client.parseNumber(v), String(v)));
    [SOURCES[0], { type: 'repeater', repeater: 'r', line: 'l', values: [] }, { type: 'tags' }, null].forEach(v => {
        assert.equal(server.isSource(v), model.isReportSource(v));
    });
});
