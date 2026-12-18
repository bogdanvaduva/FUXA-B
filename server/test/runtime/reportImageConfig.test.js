'use strict';

// spec 029 TASK-003 / TASK-006: the chart.js 4 configuration of a report chart (runtime/jobs/helper/image-generator.js)

const assert = require('node:assert/strict');
const generator = require('../../runtime/jobs/helper/image-generator');

function renderer(rendered) {
    return { ChartJSNodeCanvas: function (size) { this.size = size; this.renderToBuffer = async config => { rendered.push(config); return Buffer.from('png'); }; } };
}

describe('Report chart image configuration (spec 029)', function () {

    it('one dataset per series with its color, fill and y-axis; points read as numbers in ms', function () {
        const begin = new Date(2026, 0, 1), end = new Date(2026, 0, 1, 23, 59, 59, 999);
        const series = [
            { label: 'Average', color: '#111111', yaxis: 1 },
            { label: 'Max', color: '#222222', fill: '#22222233', yaxis: 2 },
            { label: 'Min', color: '#333333', yaxis: 9 }
        ];
        const values = [
            [{ x: begin.getTime(), y: 1 }, { x: new Date(begin.getTime() + 60000), y: '2.5' }, { x: 'soon', y: 3 }, { x: end, y: null }],
            [],
            [{ x: '2026-01-01 12:00:00', y: 0 }]
        ];
        const config = generator.configuration({ size: 10 }, values, { series, range: { begin, end } });
        assert.equal(config.type, 'line');
        assert.equal(config.options.animation, false);
        assert.equal(config.options.parsing, false);
        assert.deepEqual(config.options.plugins.legend, { display: true, position: 'bottom', labels: { font: { size: 10 } } });
        const datasets = config.data.datasets;
        assert.deepEqual(datasets.map(d => [d.label, d.borderColor, d.fill, d.backgroundColor, d.yAxisID]), [
            ['Average', '#111111', false, '#111111', 'y1'], ['Max', '#222222', true, '#22222233', 'y2'], ['Min', '#333333', false, '#333333', 'y4']]);
        assert.deepEqual(datasets[0].data, [{ x: begin.getTime(), y: 1 }, { x: begin.getTime() + 60000, y: 2.5 }]);
        assert.deepEqual(datasets[2].data, [{ x: new Date(2026, 0, 1, 12).getTime(), y: 0 }]);
        const scales = config.options.scales;
        assert.deepEqual(Object.keys(scales), ['x', 'y1', 'y2', 'y4']);
        assert.deepEqual([scales.y1.position, scales.y2.position, scales.y4.position], ['left', 'right', 'right']);
        assert.deepEqual([scales.x.type, scales.x.min, scales.x.max], ['linear', begin.getTime(), end.getTime()]);
        const axis = {};
        scales.x.afterBuildTicks(axis);
        assert.deepEqual(axis.ticks.map(t => new Date(t.value).getHours()), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
        assert.deepEqual(scales.x.ticks.callback(new Date(2026, 0, 1, 14).getTime()), '14:00');
    });

    it('points in time order whatever the order of the rows (chart.js is told the data is sorted)', function () {
        const t0 = new Date(2026, 0, 1, 10).getTime();
        const config = generator.configuration({}, [[{ x: t0 + 7200000, y: 3 }, { x: t0, y: 1 }, { x: t0 + 3600000, y: 2 }]],
            { series: [{ label: 'a', color: '#111111', yaxis: 1 }], range: { begin: t0, end: t0 + 7200000 } });
        assert.deepEqual(config.data.datasets[0].data.map(p => p.y), [1, 2, 3]);
        assert.equal(config.options.parsing, false);
    });

    it('ticks: whole hours or days of the period, at most 12, labelled in local time', function () {
        const at = (...p) => new Date(...p).getTime();
        const hours = generator.ticksFor(at(2026, 2, 9, 10, 30), at(2026, 2, 10, 10, 30));
        assert.deepEqual(hours.map(t => new Date(t).getHours()), [12, 14, 16, 18, 20, 22, 0, 2, 4, 6, 8, 10]);
        const week = generator.ticksFor(at(2025, 11, 29), at(2026, 0, 4, 23, 59, 59, 999));
        assert.deepEqual(week.map(t => new Date(t).getDate()), [29, 30, 31, 1, 2, 3, 4]);
        const month = generator.ticksFor(at(2025, 11, 1), at(2025, 11, 31, 23, 59, 59, 999));
        assert.ok(month.length <= 12 && month.length >= 4, String(month.length));
        month.forEach(t => assert.equal(new Date(t).getHours(), 0));
        assert.deepEqual(generator.ticksFor(5, 5), []);
        assert.equal(generator.tickLabel(at(2026, 0, 5), false), '05/01/2026');
        assert.deepEqual(generator.tickLabel(at(2026, 0, 5), true), ['00:00', '05/01']);
        assert.equal(generator.tickLabel(at(2026, 0, 5, 7, 0), true), '07:00');
    });

    it('without a layout (older callers): the lines of the chart, values by line id, range from the points', function () {
        const t = new Date(2026, 0, 1).getTime();
        const config = generator.configuration({ chart: { lines: [{ id: 't1', label: 'Level', color: '#4484ef' }, { id: 't2', name: 'Flow' }] } },
            { t1: [{ x: new Date(t), y: '1' }, { x: new Date(t + 3600000), y: 2 }] });
        assert.deepEqual(config.data.datasets.map(d => [d.label, d.data.length]), [['Level', 2], ['Flow', 0]]);
        assert.deepEqual([config.options.scales.x.min, config.options.scales.x.max], [t, t + 3600000]);
    });

    it('createImage loads chart.js 4 then the renderer through the given loader', async function () {
        const loaded = [];
        const rendered = [];
        const load = name => {
            loaded.push(name);
            return name === 'chart.js' ? { Chart: { version: '4.5.1' } } : renderer(rendered);
        };
        const image = await generator.createImage({ size: 12 }, [[]], { series: [{ label: 'L', color: '#000' }], range: { begin: 0, end: 3600000 } }, load);
        assert.deepEqual(loaded, ['chart.js', 'chartjs-node-canvas']);
        assert.equal(image.toString(), 'png');
        assert.equal(rendered[0].data.datasets[0].label, 'L');
    });

    it('createImage with the old plugin (chart.js 2) rejects plugin_outdated; without the plugin answers null', async function () {
        const old = name => name === 'chart.js' ? { version: '2.9.4' } : renderer([]);
        await assert.rejects(generator.createImage({}, [], { series: [], range: { begin: 0, end: 1 } }, old), err => err.code === 'plugin_outdated');
        const missing = () => { throw new Error("Cannot find module 'chart.js'"); };
        assert.equal(await generator.createImage({}, [], { series: [], range: { begin: 0, end: 1 } }, missing), null);
    });
});
