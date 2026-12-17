'use strict';

// spec 029 TASK-003: the chart.js configuration of a report chart (runtime/jobs/helper/image-generator.js)

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const Module = require('node:module');
const generator = require('../../runtime/jobs/helper/image-generator');

/** the image generator before spec 029 (its configuration as the renderer received it) */
function previousConfiguration(chartItem, values) {
    const root = path.resolve(__dirname, '../../..');
    let source;
    try {
        source = execFileSync('git', ['show', '75a844c2:server/runtime/jobs/helper/image-generator.js'], { cwd: root, encoding: 'utf8' });
    } catch (err) {
        return null;    // no git history (e.g. a source archive)
    }
    const captured = [];
    const mod = new Module('previous-image-generator.js');
    mod.paths = module.paths;
    const originalRequire = mod.require.bind(mod);
    mod.require = name => name === 'chartjs-node-canvas'
        ? { ChartJSNodeCanvas: function () { this.renderToBuffer = async config => { captured.push(config); return Buffer.alloc(1); }; } }
        : originalRequire(name);
    mod._compile(source, 'previous-image-generator.js');
    return mod.exports.createImage(chartItem, values).then(() => captured[0]);
}

describe('Report chart image configuration (spec 029)', function () {

    it('a tag chart gets exactly the configuration of before', async function () {
        const item = { size: 12, chart: { lines: [
            { id: 't1', label: 'Level', color: '#4484ef' },
            { id: 't2', label: 'Flow', color: '#ff0000', fill: '#ff000033' }
        ] } };
        const values = { t1: [{ x: 1, y: 2 }], t2: [{ x: 1, y: 3 }] };
        const before = await previousConfiguration(item, values);
        if (!before) {
            this.skip();
        }
        assert.deepEqual(generator.configuration(item, values), before);
    });

    it('a Repeater data chart: one dataset per series with its axis, axes per used number, the period', function () {
        const begin = new Date(2026, 0, 1), end = new Date(2026, 0, 1, 23, 59, 59, 999);
        const series = [
            { id: 'avg', label: 'Average', color: '#111111', yaxis: 1 },
            { id: 'max', label: 'Max', color: '#222222', fill: '#22222233', yaxis: 2 },
            { id: 'min', label: 'Min', color: '#333333', yaxis: 4 }
        ];
        const config = generator.configuration({ size: 10 }, [[{ x: begin.getTime(), y: 1 }], [], [{ x: end.getTime(), y: 0 }]],
            { series, range: { begin, end } });
        const datasets = config.data.datasets;
        assert.deepEqual(datasets.map(d => [d.label, d.borderColor, d.fill, d.backgroundColor, d.yAxisID]), [
            ['Average', '#111111', false, undefined, 'y1'], ['Max', '#222222', true, '#22222233', 'y2'], ['Min', '#333333', false, undefined, 'y4']]);
        assert.deepEqual(datasets[0].data, [{ x: begin, y: 1 }]);
        assert.deepEqual(config.options.scales.yAxes.map(a => [a.id, a.position]), [['y1', 'left'], ['y2', 'right'], ['y4', 'right']]);
        const x = config.options.scales.xAxes[0];
        assert.equal(x.type, 'time');
        assert.equal(x.time.unit, 'hour');
        assert.deepEqual([x.ticks.min, x.ticks.max], [begin, end]);
        assert.equal(x.ticks.fontSize, 10);
    });

    it('a period longer than 2 days is in days; no series keeps one y-axis', function () {
        const begin = new Date(2025, 11, 29), end = new Date(2026, 0, 4, 23, 59, 59, 999);
        const config = generator.configuration({}, [], { series: [], range: { begin, end } });
        assert.equal(config.options.scales.xAxes[0].time.unit, 'day');
        assert.deepEqual(config.options.scales.yAxes.map(a => a.id), ['y1']);
    });

    it('createImage loads the renderer through the given loader (the plugin manager)', async function () {
        const loaded = [];
        const rendered = [];
        const load = name => {
            loaded.push(name);
            return { ChartJSNodeCanvas: function () { this.renderToBuffer = async config => { rendered.push(config); return Buffer.from('png'); }; } };
        };
        const image = await generator.createImage({ chart: { lines: [{ id: 't1', label: 'L' }] } }, { t1: [] }, null, load);
        assert.deepEqual(loaded, ['chartjs-node-canvas']);
        assert.equal(image.toString(), 'png');
        assert.equal(rendered[0].data.datasets[0].label, 'L');
    });

    it('createImage without the plugin answers null', async function () {
        let installed = true;
        try { require.resolve('chartjs-node-canvas'); } catch (err) { installed = false; }
        if (installed) {
            this.skip();
        }
        assert.equal(await generator.createImage({ chart: { lines: [] } }, {}), null);
    });
});
