// spec 029 TASK-004: the report editor's chart preview (image and the notes the PDF prints), the chart items'
// period following the scheduling, and the Repeater data hint of the chart item dialog

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const rxjs = require('rxjs');

function load(relative, imports) {
    const filename = path.join(__dirname, '../src/app', relative);
    const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(diagnostics.length, 0);
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: name => (imports && imports[name]) || {}, Math, Number, String, JSON, Array, Object }, { filename });
    return exports;
}

const preview = load('_helpers/report-preview.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const source = file => fs.readFileSync(path.join(__dirname, '../src/app', file), 'utf8');

test('the preview key holds the definition and the period', () => {
    assert.equal(preview.chartPreviewKey({ chart: { id: 'c1' }, range: 'week' }), 'c1|week');
    assert.notEqual(preview.chartPreviewKey({ chart: { id: 'c1' }, range: 'day' }), preview.chartPreviewKey({ chart: { id: 'c1' }, range: 'week' }));
    assert.equal(preview.chartPreviewKey({ range: 'week' }), null);
});

test('the preview content: the image, then a note line per note with the PDF style', () => {
    const item = { width: 400, height: 300, size: 14, align: 'center' };
    assert.deepEqual(plain(preview.chartPreviewContent(item, { image: 'AAA', notes: ["Chart 'T': no data in this period."] })), [
        { image: 'data:image/png;base64,AAA', width: 400, height: 300 },
        { text: "Chart 'T': no data in this period.", style: [{ fontSize: 12, color: '#aa3333', alignment: 'center' }] }
    ]);
    assert.deepEqual(plain(preview.chartPreviewContent({}, { image: null, notes: ['n'] })),
        [{ text: 'n', style: [{ fontSize: 12, color: '#aa3333', alignment: 'left' }] }]);
    assert.deepEqual(plain(preview.chartPreviewContent({}, null)), []);
});

test('a scheduling change sets the period of tables, alarms and charts, not of text', () => {
    const items = [{ type: 't', range: 'day' }, { type: 'a', range: 'day' }, { type: 'c', range: 'day' }, { type: 'x' }];
    preview.applySchedulingRange(items, 'week', ['t', 'a', 'c']);
    assert.deepEqual(items.map(i => i.range), ['week', 'week', 'week', undefined]);
});

test('the chart item dialog names the data set and the line of a Repeater data definition', () => {
    const repeaters = [{ id: 'r1', name: 'Reports', lines: [{ id: 'l1', name: 'Level per hour' }] }];
    assert.deepEqual(plain(preview.chartSourceNames({ source: { type: 'repeater', repeater: 'r1', line: 'l1' } }, repeaters)),
        { repeater: 'Reports', line: 'Level per hour' });
    assert.deepEqual(plain(preview.chartSourceNames({ source: { type: 'repeater', repeater: 'gone', line: 'l9' } }, repeaters)),
        { repeater: 'gone', line: 'l9' });
    assert.equal(preview.chartSourceNames({ lines: [] }, repeaters), null);
    assert.equal(preview.chartSourceNames(null, repeaters), null);
});

test('generateImage asks for the notes and answers JSON', async () => {
    const requests = [];
    const http = { get: (url, options) => { requests.push({ url, options }); return rxjs.of({ image: 'AAA', notes: [] }); } };
    const service = load('_services/resources.service.ts', {
        '@angular/core': { Injectable: () => () => {} },
        '@angular/common/http': { HttpHeaders: function (init) { this.init = init; } },
        rxjs,
        '../_helpers/endpointapi': { EndPointApi: { getURL: () => '/srv' } }
    });
    const api = new service.ResourcesService(http);
    const item = { type: 'chart', range: 'week', chart: { id: 'c1' } };
    assert.deepEqual(await rxjs.firstValueFrom(api.generateImage(item)), { image: 'AAA', notes: [] });
    assert.equal(requests[0].url, '/srv/api/resources/generateImage');
    assert.deepEqual(plain(requests[0].options.params), { param: JSON.stringify(item), notes: '1' });
    assert.equal(requests[0].options.responseType, undefined, 'JSON, not text');
});

test('the report editor uses the helpers, refreshes when every preview is cached, and the dialog shows the hint', () => {
    const editor = source('reports/report-editor/report-editor.component.ts');
    assert.match(editor, /applySchedulingRange\([^;]*this\.itemChartType\]/s, 'charts follow the scheduling');
    assert.match(editor, /chartPreviewContent\(itemChart, this\.imagesList\[key\]\)/);
    assert.match(editor, /if \(!source\.length\) \{[^}]*return of\(\[\]\);/s, 'no forkJoin of nothing');
    assert.match(editor, /delete this\.imagesList\[key\]/);
    const html = source('reports/report-editor/report-item-chart/report-item-chart.component.html');
    assert.match(html, /\*ngIf="sourceNames\(\) as names">\{\{'report\.chart-source-hint' \| translate: names\}\}/);
    const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n/en.json'), 'utf8'));
    assert.match(en['report.chart-source-hint'], /\{\{repeater\}\} \/ \{\{line\}\}/);
    ['report-chart-not-found', 'report-chart-timeout', 'report-chart-failed', 'report-chart-cut', 'report-chart-skipped',
        'report-chart-no-rows', 'report-chart-placeholder', 'report-chart-no-image'].forEach(key => assert.ok(en.server[key], key));
});
