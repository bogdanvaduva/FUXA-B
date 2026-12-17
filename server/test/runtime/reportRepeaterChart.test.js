'use strict';

// spec 029 TASK-003: PDF report charts from Repeater data (runtime/jobs/report.js, ADR-003, ADR-004)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Pdfmake = require('pdfmake');
const Report = require('../../runtime/jobs/report');
const realRows = require('../../runtime/project/repeater-rows');
const createLocalization = require('../../runtime/localization').create;

// 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const SOURCE = {
    type: 'repeater', repeater: 'rep', line: 'lvl', axis: 'hour',
    values: [{ column: 'avg_level', label: 'Average', color: '#111111' }, { column: 'max_level', label: 'Max', yaxis: 2 }]
};
const LINE = { id: 'lvl', name: 'Level per hour', type: 'db', daq: 'Tank1', sql: 'SELECT 1' };

describe('PDF report charts from Repeater data (spec 029)', function () {
    let directory, documents, original;

    beforeEach(function () {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-report-repeater-'));
        documents = [];
        original = Pdfmake.prototype.createPdfKitDocument;
        Pdfmake.prototype.createPdfKitDocument = function (definition, options) {
            documents.push(JSON.parse(JSON.stringify(definition)));     // pdfmake rewrites the definition
            return original.call(this, definition, options);
        };
    });

    afterEach(function () {
        Pdfmake.prototype.createPdfKitDocument = original;
        fs.rmSync(directory, { recursive: true, force: true });
    });

    function setup(options = {}) {
        const calls = { load: [], nodes: [], images: [] };
        const charts = options.charts || [{ id: 'c1', name: 'Tank level', lines: [], source: SOURCE }];
        const runtime = {
            settings: Object.assign({ reportsDir: directory }, options.settings),
            logger: { info() {}, error() {}, warn() {} },
            devices: { getTagFormat() { return 0; } },
            project: {
                getCharts: () => charts,
                getRepeaters: () => options.repeaters || [{ id: 'rep', lines: [LINE] }],
                getProject: async () => ({})
            },
            daqStorage: { async getNodesValues(ids, from, to) { calls.nodes.push({ ids, from, to }); return { t1: [{ x: from, y: 1 }] }; } }
        };
        if (options.localization) {
            runtime.localization = options.localization;
        }
        const repeaterRows = Object.assign({}, realRows, {
            load: async (rt, line, period, access) => {
                calls.load.push({ line, period, access });
                if (options.loadError) {
                    throw options.loadError;
                }
                return options.result || { rows: [{ hour: period.from, avg_level: 1, max_level: 2 }], cut: false };
            },
            serverProject: () => 'server-project'
        });
        const imageGenerator = {
            async createImage(chartItem, values, layout) {
                calls.images.push({ chartItem, values, layout });
                return options.noImage ? null : PNG;
            }
        };
        return { runtime, calls, deps: { repeaterRows, imageGenerator } };
    }

    function report(items) {
        return { name: 'r', scheduling: 'none', docproperty: {}, content: { items } };
    }

    function chartItem(range, chart) {
        return { type: 'chart', align: 'left', size: 14, range, width: 500, height: 350, chart: chart || { id: 'c1', name: 'Tank level', lines: [] } };
    }

    async function run(env, items, now) {
        const file = await Report.create(report(items), env.runtime, env.deps).execute(now || new Date(2026, 0, 7, 2, 30), true);
        assert.equal(fs.readFileSync(file).subarray(0, 5).toString(), '%PDF-');
        return documents[documents.length - 1].content;
    }

    const notesOf = content => [].concat(...content.map(c => c.stack ? c.stack : [c])).filter(c => typeof c.text === 'string').map(c => c.text);

    it('loads the line of the current definition for the previous week, exclusive end, as the server', async function () {
        const env = setup();
        const content = await run(env, [chartItem('week')]);     // Wednesday 2026-01-07
        assert.equal(env.calls.load.length, 1);
        const { line, period, access } = env.calls.load[0];
        assert.equal(line, LINE);
        assert.equal(period.from, new Date(2025, 11, 29).getTime());
        assert.equal(period.to, new Date(2026, 0, 5).getTime());
        assert.deepEqual(period.item, {});
        assert.equal(access.getProject, 'server-project');
        const image = env.calls.images[0];
        assert.deepEqual(image.layout.series.map(s => [s.label, s.yaxis]), [['Average', 1], ['Max', 2]]);
        assert.deepEqual(image.values, [[{ x: period.from, y: 1 }], [{ x: period.from, y: 2 }]]);
        assert.equal(image.layout.range.begin.getTime(), period.from);
        assert.ok(content[0].image.startsWith('data:image/png;base64,'), 'the image alone, no note');
        assert.equal(env.calls.nodes.length, 0, 'no tag history read');
    });

    it('day and month periods; none = the 24 hours before the run', async function () {
        const env = setup();
        const now = new Date(2026, 2, 10, 2, 30);
        await run(env, [chartItem('day'), chartItem('month'), chartItem('none')], now);
        const periods = env.calls.load.map(c => [c.period.from, c.period.to]);
        assert.deepEqual(periods, [
            [new Date(2026, 2, 9).getTime(), new Date(2026, 2, 10).getTime()],
            [new Date(2026, 1, 1).getTime(), new Date(2026, 2, 1).getTime()],
            [now.getTime() - 24 * 3600 * 1000, now.getTime() + 1]
        ]);
    });

    it('uses the definition as it is now, not the copy kept in the report', async function () {
        const changed = Object.assign({}, SOURCE, { line: 'other', values: [{ column: 'v', label: 'New' }] });
        const other = { id: 'other', type: 'db', daq: 'Tank1', sql: 'SELECT 2' };
        const env = setup({ charts: [{ id: 'c1', name: 'Tank level', lines: [], source: changed }], repeaters: [{ id: 'rep', lines: [LINE, other] }],
            result: { rows: [{ hour: 1, v: 3 }], cut: false } });
        await run(env, [chartItem('week', { id: 'c1', name: 'Tank level', lines: [], source: SOURCE })]);
        assert.equal(env.calls.load[0].line, other);
        assert.deepEqual(env.calls.images[0].layout.series.map(s => s.label), ['New']);
    });

    it('prints a note for each problem and still produces the PDF', async function () {
        const timeout = { code: 'timeout', message: 'stopped' };
        const cases = [
            [{ loadError: timeout }, "Chart 'Tank level': the data took longer than the time per load and was not drawn."],
            [{ loadError: { code: 'query_error', message: 'no such table: data' } }, "Chart 'Tank level': the data could not be loaded (no such table: data)."],
            [{ result: { rows: [], cut: false } }, "Chart 'Tank level': no data in this period."],
            [{ result: { rows: [{ hour: 1, avg_level: 1 }, { hour: 2, avg_level: 2 }], cut: true } }, "Chart 'Tank level': only the first 2 rows are drawn (Rows per load)."],
            [{ result: { rows: [{ hour: 'x', avg_level: 1 }, { hour: 1, avg_level: 'n/a' }, { hour: 2, avg_level: 1 }], cut: false } }, "Chart 'Tank level': 2 rows were left out (no time or no number)."],
            [{ repeaters: [{ id: 'rep', lines: [] }] }, "Chart 'Tank level': its definition or its Repeater data line no longer exists."],
            [{ charts: [] }, "Chart 'Tank level': its definition or its Repeater data line no longer exists."],
            [{ noImage: true }, "Chart 'Tank level': the image could not be drawn (plugin Chart image for Report)."]
        ];
        for (const [options, note] of cases) {
            documents = [];
            const env = setup(options);
            const copy = { id: 'c1', name: 'Tank level', lines: [], source: SOURCE };
            const content = await run(env, [chartItem('week', copy), { type: 'text', text: 'after', align: 'left', size: 10 }]);
            assert.ok(notesOf(content).includes(note), `${note} in ${JSON.stringify(notesOf(content))}`);
            assert.equal(content[content.length - 1].text, 'after', 'the rest of the report is produced');
        }
    });

    it('notes in the server language, English when a key is missing', async function () {
        const localization = createLocalization();
        localization.init({ i18nPath: path.resolve(__dirname, '../../../client/src/assets/i18n'), logger: { warn() {} } });
        const env = setup({ settings: { language: 'ro' }, localization, result: { rows: [], cut: false } });
        const content = await run(env, [chartItem('week')]);
        assert.ok(notesOf(content).includes("Graficul 'Tank level': nu există date în această perioadă."), JSON.stringify(notesOf(content)));
        const en = setup({ settings: { language: 'de' }, localization, result: { rows: [], cut: false } });
        assert.ok(notesOf(await run(en, [chartItem('week')])).includes("Chart 'Tank level': no data in this period."));
    });

    it('a tag chart reads its tags as before; a placeholder line is left out with a note', async function () {
        const lines = [{ id: 't1', name: 'Level', device: 'd1', label: 'Level', color: '#4484ef' },
            { id: '@PR', name: '@PR', device: '@', label: '@Presiuni', color: '#ff0000' }];
        const env = setup({ charts: [{ id: 'c2', name: 'Presiuni', lines }] });
        const plain = setup({ charts: [] });
        const item = chartItem('week', { id: 'c2', name: 'Presiuni', lines });
        const content = await run(env, [item]);
        assert.deepEqual(env.calls.nodes.map(n => n.ids), [['t1']]);
        assert.deepEqual(env.calls.images[0].chartItem.chart.lines.map(l => l.id), ['t1']);
        // ADR-005: the lines are drawn from a layout too (label, color, the item's period)
        assert.deepEqual(env.calls.images[0].layout.series, [{ label: 'Level', color: '#4484ef', fill: undefined, yaxis: 1 }]);
        assert.equal(env.calls.images[0].layout.range.begin.getTime(), new Date(2025, 11, 29).getTime());
        assert.deepEqual(notesOf(content), ["Chart 'Presiuni': the line '@PR' is a placeholder and has no tag in a report."]);
        assert.equal(env.calls.load.length, 0);
        // without placeholders: the item itself, the copy's lines, as before spec 029
        const tagItem = chartItem('week', { id: 'c3', name: 'Flow', lines: [lines[0]] });
        const tagContent = await run(plain, [tagItem]);
        assert.equal(plain.calls.images[0].chartItem, tagItem);
        assert.deepEqual(plain.calls.images[0].values, [[{ x: new Date(2025, 11, 29).getTime(), y: 1 }]]);
        assert.deepEqual(plain.calls.nodes, [{ ids: ['t1'], from: new Date(2025, 11, 29).getTime(), to: new Date(2026, 0, 4, 23, 59, 59, 999).getTime() }]);
        assert.ok(tagContent[0].image, 'the image object, as before');
    });

    it('the image renderer is loaded through the plugin manager (<userDir>/_pkg)', async function () {
        const env = setup();
        const asked = [];
        env.runtime.plugins = { manager: { require: name => { asked.push(name); return { marker: true }; } } };
        let loader;
        env.deps.imageGenerator = { async createImage(chartItem, values, layout, load) { loader = load; return PNG; } };
        await run(env, [chartItem('week')]);
        assert.deepEqual(loader('chartjs-node-canvas'), { marker: true });
        assert.deepEqual(asked, ['chartjs-node-canvas']);
    });

    it('the old plugin (chart.js 2): a note asks to update it, the report is produced', async function () {
        const env = setup();
        env.deps.imageGenerator = { async createImage() { throw Object.assign(new Error('chart.js 2.9.4 is installed, 4 is needed'), { code: 'plugin_outdated' }); } };
        const content = await run(env, [chartItem('week')]);
        assert.deepEqual(notesOf(content), ["Chart 'Tank level': update the plugin Chart image for Report on the Plugins page to draw this chart."]);
    });

    it('a runtime without getCharts (older stubs) keeps the copy', async function () {
        const env = setup();
        delete env.runtime.project.getCharts;
        await run(env, [chartItem('week', { id: 'c1', name: 'Tank level', lines: [{ id: 't1', label: 'L' }], source: SOURCE })]);
        assert.equal(env.calls.load.length, 0);
        assert.deepEqual(env.calls.nodes.map(n => n.ids), [['t1']]);
    });

    it('preview: real rows and notes for a Repeater data chart, sample values for a tag chart', async function () {
        const env = setup({ result: { rows: [], cut: false } });
        const preview = await Report.create(null, env.runtime, env.deps).getChartPreview(chartItem('day'));
        assert.equal(preview.image, PNG.toString('base64'));
        assert.deepEqual(preview.notes, ["Chart 'Tank level': no data in this period."]);
        assert.equal(env.calls.load.length, 1);
        const tags = setup({ charts: [], noImage: true });
        const tagPreview = await Report.create(null, tags.runtime, tags.deps).getChartPreview(chartItem('day', { id: 'c9', name: 'Flow', lines: [{ id: 't1' }] }));
        assert.equal(tagPreview.image, null);
        assert.equal(tags.calls.nodes.length, 0, 'no history read for a preview');
        assert.equal(tags.calls.images[0].values[0].length, 2, 'sample values');
        assert.deepEqual(tagPreview.notes, ["Chart 'Flow': the image could not be drawn (plugin Chart image for Report)."]);
    });
});
