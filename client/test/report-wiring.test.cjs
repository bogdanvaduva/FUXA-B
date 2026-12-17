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

function loadGraphBase(service) {
    const filename = path.join(app, 'gauges/controls/html-graph/graph-base/graph-base.component.ts');
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true }
    });
    const exports = {};
    const ChartRangeType = { last8h: 'chart.rangetype-last8h', last1d: 'chart.rangetype-last1d', last3d: 'chart.rangetype-last3d', last1w: 'chart.rangetype-last1w' };
    const hours = { last8h: 8, last1d: 24, last3d: 72, last1w: 168 };
    const stubs = {
        '@angular/core': { Component: () => cls => cls, Output: () => () => {}, EventEmitter: class {}, inject: token => token.instance ?? null },
        'rxjs': require('rxjs'),
        'rxjs/operators': require('rxjs/operators'),
        '../../../../_models/chart': { ChartRangeType, ChartRangeConverter: { ChartRangeToHours: key => hours[key] || 0 } },
        '../../../../_models/report-source': { REPORT_MIN_REFRESH_SEC: 10 },
        '../../../../_services/report-data.service': { ReportDataService: { instance: service } },
        '@ngx-translate/core': { TranslateService: { instance: { instant: (key, params) => params ? `${key}:${params.value}` : key } } },
        '@angular/material/dialog': { MatDialog: {} }
    };
    vm.runInNewContext(outputText, { exports, require: name => stubs[name] || {}, Date, Number, Math, Object }, { filename });
    return exports.GraphBaseComponent;
}

test('graph control: a report graph loads its rows for the menu period (default the last day, or its last range), notes cut, skipped and errors', () => {
    const { of } = require('rxjs');
    const calls = [];
    let answer = { rows: [{ a: 1 }], count: 1, cut: true };
    const GraphBase = loadGraphBase({ load: (source, from, to, item) => { calls.push({ source, from, to, item }); return of(answer); } });
    const graph = new GraphBase();
    graph.isEditor = false;
    graph.setReportRows = () => 2;
    const source = { type: 'repeater', repeater: 'r', line: 'l', axis: 'day', values: [{ column: 'm3' }] };
    graph.setReport(source, { site: 'A' });
    graph.loadReport();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].to - calls[0].from, 24 * 3600 * 1000, 'the last day by default');
    assert.deepEqual(plain(calls[0].item), { site: 'A' });
    assert.equal(graph.reportRangeLabel(), 'chart.rangetype-last1d');
    assert.equal(graph.reportNote, 'report.note-cut:1\nreport.note-skipped:2');
    assert.equal(graph.reportNoteWarn, true);

    graph.onReportRange('last1w');
    assert.equal(calls[1].to - calls[1].from, 168 * 3600 * 1000);
    answer = { rows: [], count: 0, cut: false, error: 'timeout' };
    graph.onReportRange('last3d');
    assert.equal(graph.reportNote, 'report.error-timeout');
    answer = { rows: [], count: 0, cut: false };
    graph.setReportRows = () => 0;
    graph.reportRange = { from: 1000, to: 2000 };
    graph.loadReport();
    assert.deepEqual([calls[3].from, calls[3].to], [1000, 2000], 'the dates of the date range dialog');
    assert.equal(graph.reportNote, '');

    // the period at start follows the graph's last range when the menu has it
    const other = new GraphBase();
    assert.equal(other.initialReportRange('last3d'), 'last3d');
    assert.equal(other.initialReportRange('last1h'), 'last1d');
    // the start triggers (options set, the bar's refresh timer) load once
    const started = new GraphBase();
    started.isEditor = false;
    started.setReportRows = () => 0;
    started.setReport(source);
    started.requestReportLoad();
    started.requestReportLoad();
    assert.equal(calls.length, 5, 'one load for two start triggers');
    started.loadReport(true);
    assert.equal(calls.length, 6, 'a refresh by the user always loads');
    // in the editor: no load
    const editor = new GraphBase();
    editor.isEditor = true;
    editor.setReport(source);
    editor.loadReport();
    assert.equal(calls.length, 6);
});

test('graph controls: bar and pie draw the rows with toGraphData, own toolbar only for a report graph; tag graphs as before', () => {
    const bar = read('gauges/controls/html-graph/graph-bar/graph-bar.component.ts');
    assert.match(bar, /onRefresh\(user\?: boolean\) \{\s*if \(this\.report\) \{[\s\S]*?this\.loadReport\(true\);[\s\S]*?this\.requestReportLoad\(\);[\s\S]*?return;/);
    assert.match(bar, /toGraphData\(rows, this\.report, false\)/);
    assert.match(bar, /if \(this\.property && !this\.report\)/);
    assert.match(bar, /this\.stopReport\(\)/);
    const pie = read('gauges/controls/html-graph/graph-pie/graph-pie.component.ts');
    assert.match(pie, /toGraphData\(rows, this\.report, true\)/);
    assert.match(pie, /this\.stopReport\(\)/);
    for (const file of ['graph-bar/graph-bar.component.scss', 'graph-pie/graph-pie.component.css']) {
        assert.match(read(`gauges/controls/html-graph/${file}`), /\.report-toolbar \{[^}]*pointer-events: auto;/, `${file}: usable in the view`);
    }
    for (const file of ['graph-bar/graph-bar.component.html', 'graph-pie/graph-pie.component.html']) {
        const html = read(`gauges/controls/html-graph/${file}`);
        assert.match(html, /\*ngIf="report && !isEditor"[\s\S]*?onReportRange\(ev\.key\)[\s\S]*?onReportDateRange\(\)[\s\S]*?onRefresh\(true\)[\s\S]*?reportNote/, file);
    }
    assert.match(read('gauges/controls/html-graph/graph-bar/graph-bar.component.html'), /\*ngIf="barChartOptions\.offline && !report"/);
    const gauges = read('gauges/gauges.component.ts');
    assert.match(gauges, /if \(isReportSource\(graph\.source\)\) \{[\s\S]*?gauge\.setReport\(GaugesManager\.translatedReport\(graph\.source, translate\), itemValues\);/);
    assert.ok(en['report.range-custom']);
});

test('editor: Use Repeater data... of a chart and of a graph opens the source dialog; Use tag lines removes the source; the list shows the value columns', () => {
    const dialog = read('editor/report-source/report-source.component.ts');
    assert.match(dialog, /RepeaterUtils\.testSql\(line\.daq, line\.sql, true\)/, 'Load columns of a DB line: the SQL with its parameters');
    assert.match(dialog, /this\.params = result\?\.params \|\| \[\];/);
    assert.match(dialog, /this\.reportDataService\.load\(this\.form, /, 'URL lines: the rows of the last 24 h');
    assert.doesNotMatch(dialog, /kind/, 'the dialog only sets up Repeater data');
    assert.match(read('editor/chart-config/chart-config.component.ts'), /chart\.source = result\.source;[^}]*chart\.lines = \[\];/, 'Repeater data removes the tag lines');
    assert.match(read('editor/graph-config/graph-config.component.ts'), /graph\.source = result\.source;[^}]*graph\.sources = \[\];/, 'Repeater data removes the tag sources');
    assert.doesNotMatch(read('editor/report-source/report-source.component.html'), /source-tags|kind/);
    assert.match(dialog, /cleanReportSource\(this\.form, !!this\.data\?\.chart\)/);
    const html = read('editor/report-source/report-source.component.html');
    assert.match(html, /mat-dialog-title/, 'draggable by its title (spec 024)');
    assert.match(html, /class="form-row/);
    assert.doesNotMatch(html, /style="width/, 'no fixed widths (spec 023 ADR-004)');
    assert.match(html, /\[matAutocomplete\]="columnsAuto"/);
    assert.match(read('app.module.ts'), /ChartConfigComponent,\s*ReportSourceComponent,/);
    const repeater = read('_models/repeater.ts');
    assert.match(repeater, /report \? \{ daq, sql, report: true \} : \{ daq, sql \}/);

    for (const [name, item] of [['chart', 'chart'], ['graph', 'graph']]) {
        const html = read(`editor/${name}-config/${name}-config.component.html`);
        assert.match(html, new RegExp(`onEditSource\\(${item}\\)[\\s\\S]*?\\(${item}\\.source \\? 'report\\.source-menu-change' : 'report\\.source-menu'\\)`), name);
        assert.ok(html.indexOf('onAdd') < html.indexOf(`onEditSource(${item})`), `${name}: tag entries come before the switch to Repeater data`);
        assert.match(html, new RegExp(`\\*ngIf="${item}\\.source" \\(click\\)="onUseTags\\(${item}\\)"[\\s\\S]*?'report\\.menu-use-tags'`), `${name}: Use tag lines`);
        assert.match(html, new RegExp(`\\*ngIf="!${item}\\.source" \\(click\\)="onAdd`), `${name}: adding tags hidden with a source`);
        assert.match(html, /'report\.source-list' \| translate/);
        const code = read(`editor/${name}-config/${name}-config.component.ts`);
        assert.match(code, new RegExp(`if \\(result\\.source\\) \\{\\s*${item}\\.source = result\\.source;[^}]*\\} else \\{\\s*delete ${item}\\.source;`));
    }
    ['report.source-menu', 'report.source-menu-change', 'report.menu-tag', 'report.source-repeater-hint', 'report.menu-use-tags', 'report.source-title', 'report.source-load', 'report.source-list',
        'report.source-error-line', 'report.source-error-axis', 'report.source-error-values'].forEach(key => assert.ok(en[key], key));
});

test('control settings: a chart fed by Repeater data is History with its Date range; a bar graph has its own period list', () => {
    const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n/en.json'), 'utf8'));
    const chart = read('gauges/controls/html-chart/chart-property/chart-property.component.ts');
    assert.match(chart, /if \(this\.isReportChart\(\)\) \{[^}]*this\.chartViewValue = ChartViewType\.history;/, 'forced to History');
    assert.match(chart, /if \(!ChartRangeType\[this\.options\.lastRange\]\) \{\s*this\.options\.lastRange = <any>Utils\.getEnumKey\(ChartRangeType, ChartRangeType\.last8h\);/);
    assert.match(chart, /if \(this\.isReportChart\(\) && this\.chartViewValue !== ChartViewType\.history\) \{\s*this\.onChartChanged\(\);/, 'an older Realtime setting is corrected on open');
    const chartHtml = read('gauges/controls/html-chart/chart-property/chart-property.component.html');
    assert.match(chartHtml, /\[\(value\)\]="chartViewValue" \[disabled\]="isReportChart\(\)"/);
    assert.match(chartHtml, /\*ngIf="isReportChart\(\)">\{\{'report\.chart-mode-hint'/);
    const graph = read('gauges/controls/html-graph/graph-property/graph-property.component.ts');
    assert.match(graph, /if \(this\.isReportGraph\(this\.graphCtrl\.value\)\) \{[^}]*ChartRangeType\[this\.options\.lastRange\] \? this\.options\.lastRange : 'last1d'[^}]*this\.options\.dateGroup = null;/);
    const graphHtml = read('gauges/controls/html-graph/graph-property/graph-property.component.html');
    assert.match(graphHtml, /graphType === graphBarType && isReportGraph\(graphCtrl\.value\)[\s\S]*?reportRangeType \| enumToArray[\s\S]*?'report\.graph-range-hint'/);
    assert.match(graphHtml, /graphType === graphBarType && !isReportGraph\(graphCtrl\.value\)[\s\S]*?'graph\.property-date-group'[\s\S]*?'graph\.property-offline'/, 'group and offline only for tags');
    // the bar graph opens with the period of its settings (keys of ChartRangeType)
    assert.match(read('gauges/controls/html-graph/graph-bar/graph-bar.component.ts'), /super\.initialReportRange\(this\.barChartOptions\?\.lastRange\)/);
    ['report.chart-mode-hint', 'report.graph-range-hint'].forEach(key => assert.ok(en[key], key));
});
