'use strict';

/**
 * The image of a report chart, drawn by the plugin "Chart image for Report" (chartjs-node-canvas 5, chart.js 4).
 * bSCADA (spec 029, ADR-005): one configuration for tag and Repeater data charts; the x axis is linear in
 * milliseconds with our own ticks at whole hours or days (chart.js 4's time axis would need a date adapter).
 */

const { parseTime, parseNumber } = require('../../project/report-chart-rows');

const width = 1200; //px
const height = 900; //px
const backgroundColour = 'white';

/** up to this period the ticks are hours, else days */
const HOUR_UNIT_MAX_MS = 2 * 24 * 3600 * 1000;
const HOUR_STEPS = [1, 2, 3, 4, 6, 12];
const DAY_STEPS = [1, 2, 7, 14, 28];
const MAX_TICKS = 12;

function _pad(value) {
    return String(value).padStart(2, '0');
}

/** tick values (ms) at whole local hours or days of the period, at most MAX_TICKS */
function ticksFor(begin, end) {
    const from = Number(begin), to = Number(end);
    if (!isFinite(from) || !isFinite(to) || to <= from) {
        return [];
    }
    const hours = (to - from) <= HOUR_UNIT_MAX_MS;
    const steps = hours ? HOUR_STEPS : DAY_STEPS;
    for (const step of steps) {
        const list = [];
        const d = new Date(from);
        if (hours) {
            d.setMinutes(0, 0, 0);
            while (d.getHours() % step) {
                d.setHours(d.getHours() + 1);
            }
        } else {
            d.setHours(0, 0, 0, 0);
        }
        if (d.getTime() < from) {
            hours ? d.setHours(d.getHours() + step) : d.setDate(d.getDate() + 1);
        }
        while (d.getTime() <= to && list.length <= MAX_TICKS) {
            list.push(d.getTime());
            hours ? d.setHours(d.getHours() + step) : d.setDate(d.getDate() + step);
        }
        if (list.length <= MAX_TICKS) {
            return list;
        }
    }
    return [from, to];
}

/** the label of a tick in the server's local time: HH:mm (DD/MM at midnight) for hours, else DD/MM/YYYY */
function tickLabel(value, hours) {
    const d = new Date(Number(value));
    if (!hours) {
        return `${_pad(d.getDate())}/${_pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    }
    const time = `${_pad(d.getHours())}:${_pad(d.getMinutes())}`;
    return (d.getHours() === 0 && d.getMinutes() === 0) ? [time, `${_pad(d.getDate())}/${_pad(d.getMonth() + 1)}`] : time;
}

/** the layout of a tag chart: one series per line, values by line id */
function _layoutOfLines(chartItem, chartValues, range) {
    const lines = (chartItem.chart && chartItem.chart.lines) || [];
    return {
        layout: {
            series: lines.map(line => ({ label: line.label || line.name || line.id, color: line.color, fill: line.fill, yaxis: Number(line.yaxis) || 1 })),
            range: range
        },
        values: lines.map(line => (chartValues && chartValues[line.id]) || [])
    };
}

function _points(list) {
    const points = [];
    (Array.isArray(list) ? list : []).forEach(point => {
        const x = parseTime(point && point.x);
        const y = parseNumber(point && point.y);
        if (x !== null && y !== null) {
            points.push({ x, y });
        }
    });
    // in time order: the configuration tells chart.js the data is sorted (parsing: false, normalized: true),
    // and the rows of a Repeater data line come in the order of its SQL or URL
    return points.sort((a, b) => a.x - b.x);
}

/**
 * The chart.js 4 configuration of a report chart.
 * layout { series: [{ label, color, fill, yaxis }], range: { begin, end } }, values[i] the points of series[i];
 * without layout (legacy callers): the lines of chartItem.chart, values by line id, range from the points.
 */
function configuration(chartItem, chartValues, layout) {
    let values = chartValues;
    if (!layout) {
        const built = _layoutOfLines(chartItem, chartValues, null);
        layout = built.layout;
        values = built.values;
    }
    const fontSize = chartItem.size || 14;
    const datasets = layout.series.map((series, i) => ({
        label: series.label,
        borderColor: series.color,
        backgroundColor: series.fill || series.color,
        fill: !!series.fill,
        borderWidth: 1,
        spanGaps: false,
        pointRadius: 0,
        yAxisID: 'y' + (Math.min(4, Math.max(1, Number(series.yaxis) || 1))),
        data: _points(values && values[i])
    }));
    let begin = layout.range && Number(layout.range.begin);
    let end = layout.range && Number(layout.range.end);
    if (!isFinite(begin) || !isFinite(end) || end <= begin) {
        const xs = [].concat(...datasets.map(d => d.data.map(p => p.x)));
        begin = xs.length ? Math.min(...xs) : Date.now() - 24 * 3600 * 1000;
        end = xs.length ? Math.max(...xs) : Date.now();
        if (end <= begin) {
            end = begin + 3600 * 1000;
        }
    }
    const hours = (end - begin) <= HOUR_UNIT_MAX_MS;
    const ticks = ticksFor(begin, end);
    const scales = {
        x: {
            type: 'linear',
            min: begin,
            max: end,
            afterBuildTicks: axis => { axis.ticks = ticks.map(value => ({ value })); },
            ticks: { font: { size: fontSize }, autoSkip: false, maxRotation: 0, callback: value => tickLabel(value, hours) }
        }
    };
    const used = [...new Set(datasets.map(d => d.yAxisID))].sort();
    (used.length ? used : ['y1']).forEach(id => {
        scales[id] = { type: 'linear', position: (Number(id.substring(1)) % 2) ? 'left' : 'right', ticks: { font: { size: fontSize } } };
    });
    return {
        type: 'line',
        data: { datasets },
        options: {
            animation: false,
            parsing: false,
            normalized: true,
            plugins: {
                legend: { display: true, position: 'bottom', labels: { font: { size: fontSize } } },
                title: { display: false }
            },
            elements: { point: { radius: 0 } },
            scales
        }
    };
}

/**
 * The PNG of a report chart, null without the plugin; rejects { code: 'plugin_outdated' } with a chart.js
 * below 4 (the old plugin, which would misread this configuration).
 * loadModule: how to load the plugin's packages; the plugins are installed in <userDir>/_pkg, which a plain
 * require from here doesn't search (the report passes the plugin manager's require)
 */
const createImage = async (chartItem, chartValues, layout, loadModule) => {
    const load = loadModule || require;
    let ChartJSNodeCanvas;
    try {
        const chartjs = load('chart.js');
        const version = (chartjs && chartjs.Chart && chartjs.Chart.version) || (chartjs && chartjs.version) || '';
        if (!version || Number(String(version).split('.')[0]) < 4) {
            throw Object.assign(new Error(`chart.js ${version || '?'} is installed, 4 is needed`), { code: 'plugin_outdated' });
        }
        ChartJSNodeCanvas = load('chartjs-node-canvas').ChartJSNodeCanvas;
    } catch (err) {
        if (err && err.code === 'plugin_outdated') {
            throw err;
        }
        return null;
    }
    const renderer = new ChartJSNodeCanvas({ width, height, backgroundColour });
    return await renderer.renderToBuffer(configuration(chartItem, chartValues, layout));
}

module.exports = {
    createImage,
    configuration,
    ticksFor,
    tickLabel
};
