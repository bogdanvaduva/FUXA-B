
'use strict';

const width = 1200; //px
const height = 900; //px
const backgroundColour = 'white';
var timeFormat = 'moment.ISO_8601';

/** bSCADA (spec 029): up to this period the time axis is in hours, else in days */
const HOUR_UNIT_MAX_MS = 2 * 24 * 3600 * 1000;

/**
 * The chart.js 2 configuration of a report chart (what createImage renders).
 * Without layout: the tag lines of chartItem.chart, values by line id (as before spec 029).
 * With layout { series, range: { begin, end } } (spec 029, Repeater data): one dataset per series, values[i]
 * the points { x: ms, y } of series[i], one y-axis per used axis number, the period as the time axis.
 */
const configuration = (chartItem, chartValues, layout) => {
    let datasets = [];
    if (!layout) {
        chartItem.chart.lines.forEach(line => {
            datasets.push({
                label: line.label,
                borderColor: line.color,
                data: chartValues[line.id],
                fill: (line.fill) ? true : false,
                backgroundColor: line.fill,
                borderWidth: 1
            });
        });
    } else {
        layout.series.forEach((series, i) => {
            datasets.push({
                label: series.label,
                borderColor: series.color,
                data: (chartValues[i] || []).map(point => ({ x: new Date(point.x), y: point.y })),
                fill: (series.fill) ? true : false,
                backgroundColor: series.fill,
                borderWidth: 1,
                spanGaps: false,
                yAxisID: 'y' + series.yaxis
            });
        });
    }
    const configuration = {
        type: 'line',
        data: {
            labels: [],
            datasets: datasets,
        },
        options: {
            legend: {
                display: true,
                position: 'bottom',
                labels: {
                    fontSize: chartItem.size || 14
                }
            },
            elements: {
                point:{
                    radius: 0
                }
            },
            scales: {
            xAxes: [{
                type: 'time',
                fontSize: 20,
                time: {
                    unit: 'day',
                    unitStepSize: 1,
                    displayFormats: {
                    'day': 'DD/MM/YYYY'
                    }
                },
                displayFormats: {
                    year: 'YYYY'
                },
                scaleLabel: {
                    display: false,
                    labelString: 'Date',
                },
                ticks: {
                    fontSize: chartItem.size || 14
                }
            }],
            yAxes: [{
                ticks: {
                    fontSize: chartItem.size || 14
                }
            }],
            title: {
                display: false,
            }
            }
        }
    };
    if (layout) {
        const xAxis = configuration.options.scales.xAxes[0];
        const begin = layout.range.begin.getTime(), end = layout.range.end.getTime();
        const hours = (end - begin) <= HOUR_UNIT_MAX_MS;
        xAxis.time = hours ? { unit: 'hour', displayFormats: { hour: 'HH:mm' } } : { unit: 'day', unitStepSize: 1, displayFormats: { day: 'DD/MM/YYYY' } };
        xAxis.ticks = { fontSize: chartItem.size || 14, min: new Date(begin), max: new Date(end) };
        const used = [...new Set(layout.series.map(series => series.yaxis))].sort();
        configuration.options.scales.yAxes = (used.length ? used : [1]).map(axis => ({
            id: 'y' + axis,
            position: (axis % 2) ? 'left' : 'right',
            ticks: {
                fontSize: chartItem.size || 14
            }
        }));
    }
    return configuration;
}

/**
 * The PNG of a report chart, null without the plugin "Chart image for Report".
 * loadModule (spec 029): how to load 'chartjs-node-canvas'; the plugins are installed in <userDir>/_pkg, which a
 * plain require from here doesn't search (the report passes the plugin manager's require)
 */
const createImage = async (chartItem, chartValues, layout, loadModule) => {
    try {
        const { ChartJSNodeCanvas } = (loadModule || require)('chartjs-node-canvas');
        const chartJSNodeCanvas = new ChartJSNodeCanvas({ width, height, backgroundColour });
        return await chartJSNodeCanvas.renderToBuffer(configuration(chartItem, chartValues, layout));
    } catch {}
    return null;
}

module.exports = {
    createImage,   //for exporting to another file
    configuration
};
