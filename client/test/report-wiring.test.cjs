// spec 028: the wiring of the charts fed by Repeater data (TASK-006 to TASK-009): the data service, the item values
// passed by the Repeater and the views, the chart and graph controls, the editor

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const app = path.join(__dirname, '../src/app');
const read = relative => fs.readFileSync(path.join(app, relative), 'utf8');

function loadService() {
    const filename = path.join(app, '_services/report-data.service.ts');
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true }
    });
    const exports = {};
    const stubs = {
        '@angular/core': { Injectable: () => cls => cls },
        '../_models/report-source': { REPORT_BROWSER_MAX_ROWS: 10000 }
    };
    vm.runInNewContext(outputText, { exports, require: name => stubs[name] || {}, String, Array, Object }, { filename });
    return exports.ReportDataService;
}

const plain = value => JSON.parse(JSON.stringify(value));

test('data service: DB and server URL lines are posted to the rows route with the period and the item', () => {
    const service = read('_services/report-data.service.ts');
    assert.match(service, /'\/api\/daq\/repeater\/rows'/);
    assert.match(service, /\{ repeater: source\.repeater, line: source\.line, from, to, item: itemParams\(item\) \}/);
    assert.match(service, /RepeaterUtils\.isDb\(line\) \|\| RepeaterUtils\.isServerUrl\(line\)/);
    assert.match(service, /substituteUrl\(line\.url, urlValues\(from, to, item \|\| \{\}\)\)/);
});

test('data service: browser rows cut at 10,000; errors mapped (403 not-allowed, 504 timeout, else the message)', () => {
    const ReportDataService = loadService();
    const many = new Array(10005).fill(0).map((_, i) => ({ i }));
    const cut = ReportDataService.browserRows(many);
    assert.equal(cut.cut, true);
    assert.equal(cut.count, 10000);
    assert.deepEqual(plain(ReportDataService.browserRows({ a: 1 })), { rows: [], count: 0, cut: false });
    assert.equal(ReportDataService.errorRows({ status: 403 }).error, 'not-allowed');
    assert.equal(ReportDataService.errorRows({ status: 504 }).error, 'timeout');
    assert.equal(ReportDataService.errorRows({ status: 400, error: { message: 'near "FROM": syntax error' } }).error, 'near "FROM": syntax error');
});

test('item values: the Repeater passes the item, a view its placeholder values, to the chart and graph', () => {
    const gauges = read('gauges/gauges.component.ts');
    assert.match(gauges, /initElementAdded\(ga, res, ref, isview, parent, undefined, undefined, visibility, itemSignals, itemValues\)/);
    assert.match(gauges, /this\.setChartPropety\(gauge, ga\.property, targetSignalsId, itemValues \?\? parent\?\.placeholderValues\)/);
    assert.match(gauges, /this\.setGraphPropety\(gauge, ga\.property, targetSignalsId, itemValues \?\? parent\?\.placeholderValues\)/);
    const repeater = read('gauges/controls/repeater/repeater.component.ts');
    assert.match(repeater, /itemSignals,\s*RepeaterComponent\.getPlaceholderValues\(item\)\);/);
});

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n/en.json'), 'utf8'));

test('chart control: a source chart loads the rows instead of the DAQ, keeps the period toolbar, a timer, a note and an export', () => {
    const chart = read('gauges/controls/html-chart/chart-uplot/chart-uplot.component.ts');
    assert.match(chart, /onDaqQuery\(daqQuery\?: DaqQuery\) \{\s*if \(this\.report\) \{[\s\S]*?this\.loadReport\(\);\s*return;/);
    assert.match(chart, /this\.reportDataService\.load\(this\.report, from, to, this\.reportItem\)/);
    assert.match(chart, /interval\(Math\.max\(REPORT_MIN_REFRESH_SEC, seconds\) \* 1000\)/);
    assert.match(chart, /this\.reportStop\$\.complete\(\)/);
    assert.match(chart, /if \(result\.error\) \{\s*this\.setReportNote/);
    assert.match(chart, /this\.property\?\.type === ChartViewType\.history \|\| this\.report/);
    const html = read('gauges/controls/html-chart/chart-uplot/chart-uplot.component.html');
    assert.match(html, /\*ngIf="report"[\s\S]*?onExportData\(\)/);
    assert.match(html, /class="report-note"/);
    const gauges = read('gauges/gauges.component.ts');
    assert.match(gauges, /if \(isReportSource\(chart\.source\)\) \{[\s\S]*?gauge\.setReport\(GaugesManager\.translatedReport\(chart\.source, translate\), itemValues\);[\s\S]*?return;/);
    ['report.export', 'report.note-cut', 'report.note-skipped', 'report.error-not-allowed', 'report.error-timeout', 'report.error-not-found']
        .forEach(key => assert.ok(en[key], key));
});
