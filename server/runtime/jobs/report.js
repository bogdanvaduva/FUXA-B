/*
* Report: get data, create/send/store pdf
*/
const utils = require('../utils');
const Pdfmake = require('pdfmake');
var fs = require('fs')
var path = require('path');
var imageGenerator = require('./helper/image-generator');
const repeaterRowsModule = require('../project/repeater-rows');
const chartRows = require('../project/report-chart-rows');
const { time } = require('console');

'use strict';

function Report(_property, _runtime, _deps) {
    var property = _property;
    var runtime = _runtime;
    var logger = runtime.logger;
    // bSCADA (spec 029): replaceable for tests
    var images = (_deps && _deps.imageGenerator) || imageGenerator;
    var repeaterRows = (_deps && _deps.repeaterRows) || repeaterRowsModule;
    var currentTime = 0;
    var lastExecuted;

    this.execute = function (time, force) {
        currentTime = time;
        return new Promise(async function (resolve, reject) {
            try {
                if (!_isToExecute(time) && !force) {
                    resolve(true);
                } else {
                    await _createPdfBinary().then(async filepath => {
                        if (property.receiver) {
                            let subject = `Report ${property.name}`;
                            let attachments = { path: filepath };
                            await runtime.notificatorMgr.sendMailMessage(null, property.receiver, subject, '', null, attachments).then(function () {
                                logger.info(`report.sended.successful: ${new Date()} ${property.receiver} ${property.name}`);
                            }).catch(function (senderr) {
                                logger.error(`report.send.failed: ${senderr}`);
                            });
                        }
                        lastExecuted = currentTime;
                        resolve(filepath);
                    }).catch(function (err) {
                        reject(err);
                    });
                }
            } catch (err) {
                reject(err);
            }
        });
    }

    this.getProperty = function () {
        return property;
    }

    this.getChartImage = function (itemChart, values) {
        return _getChartImage(itemChart, values);
    }

    /**
     * bSCADA (spec 029): the preview of a chart item in the report editor: { image (base64 or null), notes };
     * a Repeater data chart draws the rows of the item's period, a tag chart sample values (as getChartImage)
     */
    this.getChartPreview = function (item) {
        currentTime = Date.now();
        return _getChartData(item, true).then(async data => {
            const image = await _drawChart(data);
            return { image: image ? image.toString('base64') : null, notes: data.notes };
        });
    }

    var _getSampleValues = function (lines, timeRange) {
        let result = {};
        lines.forEach(line => {
            result[line.id] = [{x: timeRange.begin, y: Math.floor(Math.random() * 100)},
                {x: timeRange.end, y: Math.floor(Math.random() * 100)}];
        });
        return result;
    }

    var _isToExecute = function (date) {
        if (inTimeToExecute(date.getHours()) && utils.dayOfYear(lastExecuted) !== utils.dayOfYear(date)) {
            if (property.scheduling === ReportSchedulingType.day) {
                return true;
            } else if (property.scheduling === ReportSchedulingType.week && date.getDay() === 1) {      // monday
                return true;
            } else if (property.scheduling === ReportSchedulingType.month && date.getDate() === 1) {
                return true;
            }
        }
        return false;
    }

    var _createPdfBinary = function () {
        return new Promise(async function (resolve, reject) {
            var fonts = {
                Roboto: {
                    normal: path.join(__dirname, 'fonts/Roboto-Regular.ttf'),
                    bold: path.join(__dirname, 'fonts/Roboto-Medium.ttf'),
                    italics: path.join(__dirname, 'fonts/Roboto-Italic.ttf'),
                    bolditalics: path.join(__dirname, 'fonts/Roboto-MediumItalic.ttf')
                }
              };
            let pdfmake = new Pdfmake(fonts);
            await _getPdfContent(property).then(content => {
                let docPath = path.join(runtime.settings.reportsDir,`${property.name}_${utils.getDate(new Date())}.pdf`);
                const pdfDoc = pdfmake.createPdfKitDocument(content, {});
                const stream = fs.createWriteStream(docPath);
                pdfDoc.pipe(stream);
                pdfDoc.end();
                stream.on("finish", function() {
                    resolve(docPath);
                });
            }).catch(function (err) {
                reject(err);
            });
        });
    }

    var _getPdfContent = function (report) {
        return new Promise(async function (resolve, reject) {
            try {
                let docDefinition = {...report.docproperty };
                docDefinition['header'] = { text: 'FUXA by frangoteam', style:[{fontSize: 6}]};
                docDefinition['footer'] = function(currentPage, pageCount) {
                    return { text: currentPage.toString() + ' / ' + pageCount, style:[{alignment: 'right', fontSize: 8}]} ;
                },
                docDefinition['content'] = [];
                for (let i = 0; i < report.content.items.length; i++) {
                    let item = report.content.items[i];
                    if (item.type === 'text') {
                        docDefinition['content'].push({ text: item.text, style: [{ alignment: item.align, fontSize: item.size }] });
                    } else if (item.type === 'table') {
                        await _getTableContent(item).then(itemTable => {
                            const tableDateRange = _getDateRange(item.range);
                            docDefinition['content'].push({ text: `${tableDateRange.begin.toLocaleDateString()} - ${tableDateRange.end.toLocaleDateString()}`,
                                style: [{ fontSize: item.size }] });
                            docDefinition['content'].push(itemTable);
                        });
                    } else if (item.type === 'alarms') {
                        await _getAlarmsContent(item).then(itemAlarms => {
                            const alarmsDateRange = _getDateRange(item.range);
                            docDefinition['content'].push({ text: `${alarmsDateRange.begin.toLocaleDateString()} - ${alarmsDateRange.end.toLocaleDateString()}`,
                                style: [{ fontSize: item.size }] });
                            docDefinition['content'].push(itemAlarms);
                        });
                    } else if (item.type === 'chart') {
                        await _getChartContent(item).then(itemChart => {
                            docDefinition['content'].push(itemChart);
                        });
                    }
                }
                resolve(docDefinition);
            } catch (err) {
                reject(err);
            }
        });
    }

    var _getTableContent = function (item) {
        return new Promise(async function (resolve, reject) {
            try {
                let content = { layout: 'lightHorizontalLines', fontSize: item.size }; // optional
                let header = item.columns.map(col => {
                    return { text: col.label || col.tag.label || col.tag.name, bold: true, style: [{ alignment: col.align }] }
                });
                //item.columns.map(col => col.tag.address || '');
                let values = [];
                let tagsids = item.columns.filter(col => col.type !== 0).map(col => col.tag.id);
                let fncs = item.columns.filter(col => col.type !== 0).map(col => col.function);
                let formats = item.columns.filter(col => col.type !== 0).map(col => runtime.devices.getTagFormat(col.tag.id));
                let timeRange = _getDateRange(item.range);
                let options = { interval: item.interval, functions: fncs, formats: formats };
                await runtime.daqStorage.getNodesValues(tagsids, timeRange.begin.getTime(), timeRange.end.getTime(), options).then(result => {
                    if (!result || !result.length) {
                        values = [item.columns.map(col => { return {text: ''}})];
                    } else {
                        values = result;
                    }
                }).catch(function (err) {
                    values = [item.columns.map(col => { return {text: 'ERROR'}})];
                });
                content['table'] = {
                    // headers are automatically repeated if the table spans over multiple pages
                    // you can declare how many rows should be treated as headers
                    headerRows: 1,
                    widths: item.columns.map(col => col.width), //[ '*', 'auto', 100],
                    body: [
                        header,
                        ...values
                    ]
                }
                resolve(content);
            } catch (err) {
                reject(err);
            }
        });
    }

    /**
     * The chart of a report item (spec 029): the image (as before for tag charts) and, under it, a note for
     * every problem; never rejects for missing data or a missing image, so the rest of the report is produced
     */
    var _getChartContent = function (itemChart) {
        return new Promise(async function (resolve, reject) {
            try {
                const data = await _getChartData(itemChart, false);
                const image = await _drawChart(data);
                const content = [];
                if (image) {
                    content.push({
                        layout: 'lightHorizontalLines',
                        image: `data:image/png;base64,${image.toString('base64')}`,
                        // if you specify both width and height - image will be stretched
                        width: itemChart.width || 500,
                        height: itemChart.height || 350,
                        // height: 70
                    });
                }
                const fontSize = Math.max(6, (Number(itemChart.size) || 14) - 2);
                data.notes.forEach(note => content.push({ text: note, style: [{ fontSize, color: '#aa3333', alignment: itemChart.align || 'left' }] }));
                resolve(content.length === 1 ? content[0] : { stack: content });
            } catch (err) {
                reject(err);
            }
        });
    }

    /** the image of the chart data (a Buffer) or null; a missing plugin adds a note */
    var _drawChart = async function (data) {
        let image = null;
        try {
            image = await images.createImage(data.chartItem, data.values, data.layout, _requirePlugin);
        } catch (err) {
            logger.error('createImage: ' + ((err && err.message) || err));
            if (err && err.code === 'plugin_outdated') {
                data.notes.push(_note('report-chart-plugin-outdated', { chart: data.name }));
                return null;
            }
        }
        if (!image) {
            data.notes.push(_note('report-chart-no-image', { chart: data.name }));
        }
        return image;
    }

    /** ADR-005: a tag chart is drawn from the same layout as a Repeater data chart (its lines, the item's period) */
    var _linesLayout = function (chartItem, values, range) {
        const lines = (chartItem.chart && chartItem.chart.lines) || [];
        return {
            layout: {
                series: lines.map(line => ({ label: line.label || line.name || line.id, color: line.color, fill: line.fill, yaxis: Number(line.yaxis) || 1 })),
                range: range
            },
            values: lines.map(line => (values && values[line.id]) || [])
        };
    }

    /**
     * What a chart item draws (ADR-003): a definition with Repeater data -> its rows for the item's period;
     * else the tag lines of the item's copy (placeholder lines left out, ADR-004)
     * -> { chartItem, values, layout, notes, name }
     */
    var _getChartData = async function (item, preview) {
        const chart = _chartOf(item);
        const name = (chart.chart && chart.chart.name) || (item.chart && item.chart.name) || '';
        const notes = [];
        if (chart.kind === 'missing') {
            notes.push(_note('report-chart-not-found', { chart: name }));
            return { chartItem: Object.assign({}, item, { chart: Object.assign({}, item.chart, { lines: [] }) }), values: {}, layout: null, notes, name };
        }
        if (chart.kind === 'source') {
            const source = chart.chart.source;
            const period = _reportPeriod(item.range);
            const layout = { series: [], range: period };
            const chartItem = Object.assign({}, item, { chart: chart.chart });
            const found = repeaterRows.findLine(runtime.project.getRepeaters ? runtime.project.getRepeaters() : [], source.repeater, source.line);
            if (!repeaterRows.kindOf(found.line)) {
                notes.push(_note('report-chart-not-found', { chart: name }));
                return { chartItem, values: [], layout, notes, name };
            }
            try {
                const result = await repeaterRows.load(runtime, found.line, { from: period.begin.getTime(), to: period.end.getTime() + 1, item: {} },
                    { getProject: repeaterRows.serverProject(runtime) });
                const data = chartRows.toChartSeries(result.rows, source);
                layout.series = data.series;
                if (!result.rows.length) {
                    notes.push(_note('report-chart-no-rows', { chart: name }));
                }
                if (result.cut) {
                    notes.push(_note('report-chart-cut', { chart: name, count: result.rows.length }));
                }
                if (data.skipped) {
                    notes.push(_note('report-chart-skipped', { chart: name, count: data.skipped }));
                }
                return { chartItem, values: data.points, layout, notes, name };
            } catch (err) {
                const reason = ((err && err.message) || err || 'error').toString().substring(0, 200);
                logger.error(`report '${property && property.name}' chart '${name}': ${reason}`);
                notes.push(err && err.code === 'timeout' ? _note('report-chart-timeout', { chart: name }) : _note('report-chart-failed', { chart: name, reason }));
                layout.series = chartRows.toChartSeries([], source).series;
                return { chartItem, values: [], layout, notes, name };
            }
        }
        // tag lines (as before spec 029); placeholder lines ('@...') have no tag in a report
        let chartItem = item;
        const lines = (chart.chart && chart.chart.lines) || [];
        const placeholders = lines.filter(_isPlaceholder);
        if (placeholders.length || chart.chart !== item.chart) {
            chartItem = Object.assign({}, item, { chart: Object.assign({}, chart.chart, { lines: lines.filter(line => !_isPlaceholder(line)) }) });
        }
        placeholders.forEach(line => notes.push(_note('report-chart-placeholder', { chart: name, line: line.name || line.id })));
        if (preview) {
            const sample = _linesLayout(chartItem, _getSampleValues(chartItem.chart.lines, _previewRange(chartItem.range)), _previewRange(chartItem.range));
            return { chartItem, values: sample.values, layout: sample.layout, notes, name };
        }
        let values = {};
        let tagsids = chartItem.chart.lines.map(line => line.id);
        let timeRange = _getDateRange(chartItem.range);
        await runtime.daqStorage.getNodesValues(tagsids, timeRange.begin.getTime(), timeRange.end.getTime(), null).then(result => {
            if (!result) {
                values = {};
            } else {
                values = result;
            }
        }).catch(function (err) {
            values = {};
        });
        const drawn = _linesLayout(chartItem, values, timeRange);
        return { chartItem, values: drawn.values, layout: drawn.layout, notes, name };
    }

    /** ADR-003: the current definition when it has Repeater data, else the item's copy */
    var _chartOf = function (item) {
        const copy = item.chart || { lines: [] };
        const charts = (runtime.project && typeof runtime.project.getCharts === 'function') ? (runtime.project.getCharts() || []) : null;
        const def = charts ? charts.find(chart => chart && chart.id === copy.id) : null;
        if (def && chartRows.isSource(def.source)) {
            return { kind: 'source', chart: def };
        }
        if (charts && chartRows.isSource(copy.source)) {
            return def ? { kind: 'tags', chart: def } : { kind: 'missing' };
        }
        return { kind: 'tags', chart: copy };
    }

    /** a package of a plugin: through the plugin manager (<userDir>/_pkg), else the server's own modules */
    var _requirePlugin = function (name) {
        const manager = runtime.plugins && runtime.plugins.manager;
        if (manager && typeof manager.require === 'function') {
            try {
                return manager.require(name);
            } catch (err) { }
        }
        return require(name);
    }

    var _isPlaceholder = function (line) {
        return !!line && (line.device === '@' || (typeof line.id === 'string' && line.id.startsWith('@')));
    }

    /** the period of a tag chart's preview: the item's period, the last 24 hours for 'none' */
    var _previewRange = function (range) {
        return _reportPeriod(range);
    }

    /** ADR-004: the period of a Repeater data chart; 'none' = the 24 hours before the run */
    var _reportPeriod = function (range) {
        if (range === ReportDateRangeType.day || range === ReportDateRangeType.week || range === ReportDateRangeType.month) {
            return _getDateRange(range);
        }
        const now = currentTime ? new Date(currentTime).getTime() : Date.now();
        return { begin: new Date(now - 24 * 3600 * 1000), end: new Date(now) };
    }

    /** a note in the server's language (client i18n 'server' keys), English when not available */
    var _note = function (key, params) {
        let text = null;
        try {
            if (runtime.localization && typeof runtime.localization.translate === 'function') {
                text = runtime.localization.translate(runtime.settings && runtime.settings.language, key, params);
            }
        } catch (err) { }
        if (!text || text === key) {
            text = (NOTES_EN[key] || key).replace(/{{\s*(\w+)\s*}}/g, (all, name) => (params && params[name] !== undefined) ? String(params[name]) : all);
        }
        return text;
    }

    var _getChartImage = function (itemChart, values) {
        return new Promise(async function (resolve, reject) {
            const timeRange = _getDateRange(itemChart.range);
            if (!values) {
                values = _getSampleValues(itemChart.chart.lines, timeRange);
            }
            try {
                // TODO wait compatibility with arm
                imageGenerator.createImage(itemChart, values, null, _requirePlugin).then((content) => {
                    resolve(content.toString('base64'));
                }).catch(function (err) {
                    reject(err);
                    logger.error("createImage: " + err);
                });
            }  catch {
                reject('TODO node create image from canvas is not supported!');
            }
        });
    }

    var _getDateRange = function (dateRange) {
        if (dateRange === ReportDateRangeType.day) {
            var yesterday = new Date(currentTime || Date.now());
            yesterday.setDate(yesterday.getDate() - 1);
            return {
                begin: new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate()),
                end: new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 23, 59, 59, 999)
            };
        } else if (dateRange === ReportDateRangeType.week) {
            var lastWeek = new Date(currentTime || Date.now());
            lastWeek = new Date(lastWeek.setDate(lastWeek.getDate() - 7 - (lastWeek.getDay() + 6 ) % 7));
            var diff = lastWeek.getDate() - lastWeek.getDay() + (lastWeek.getDay() == 0 ? -6 : 1); // adjust when day is sunday
            lastWeek = new Date(lastWeek.setDate(diff));
            return {
                begin: new Date(lastWeek.getFullYear(), lastWeek.getMonth(), lastWeek.getDate()),
                end: new Date(lastWeek.getFullYear(), lastWeek.getMonth(), lastWeek.getDate() + 6, 23, 59, 59, 999)
            };
        } else if (dateRange === ReportDateRangeType.month) {
            var lastMonth = new Date(currentTime || Date.now());
            return {
                begin: new Date(lastMonth.getFullYear(), lastMonth.getMonth() - 1, 1, 0, 0, 0),
                end: new Date(lastMonth.getFullYear(), lastMonth.getMonth(), 0, 23, 59, 59, 999)
            };
        } else {
            return {
                begin: new Date(currentTime || Date.now()),
                end: new Date(currentTime || Date.now())
            };
        }
    }

    var _getAlarmsContent = function (item) {
        return new Promise(async function (resolve, reject) {
            try {
                let content = { layout: 'lightHorizontalLines', fontSize: item.size }; // optional
                let header = Object.values(item.propertyText).map(col => {
                    return { text: col, bold: true, style: [{ alignment: 'left' }] }
                });
                let values = [];
                const timeRange = _getDateRange(item.range);
                const query = { start: timeRange.begin.getTime(), end: timeRange.end.getTime() };
                await runtime.alarmsMgr.getAlarmsHistory(query, -1).then(result => {
                    if (!result || !result.length) {
                        values = [Object.values(item.propertyText).map(col => {
                            return { text: '', style: [{ alignment: 'left' }] }
                        })];
                     } else {
                        const property = Object.keys(item.property).filter(prop => { if (item.property[prop]) return prop; });
                        values = result.filter(alr => {
                            if (item.priority[alr.type] && (!item.alarmFilter || !!item.alarmFilter.find(name => name === alr.name))) {
                                return alr;
                            }
                        });
                        values = values.map(alr => {
                            let row = [];
                            property.forEach((prop) => {
                                var text = '';
                                if (prop === 'ontime' && alr.ontime) text = utils.getFormatDate(new Date(Number(alr.ontime)), 'ymd');
                                else if (prop === 'offtime' && alr.offtime) text = utils.getFormatDate(new Date(Number(alr.offtime)), 'ymd');
                                else if (prop === 'acktime' && alr.acktime) text = utils.getFormatDate(new Date(Number(alr.acktime)), 'ymd');
                                else if (prop === 'text') text = alr.text;
                                else if (prop === 'group') text = alr.group;
                                else if (prop === 'userack') text = alr.userack;
                                else if (prop === 'status') text = item.statusText[alr.status];
                                else if (prop === 'type') text = item.priorityText[alr.type];
                                row.push({text: text, style: [{fillColor: alr.bkcolor, color: alr.color}]});
                            });
                            return row;
                        })
                     }
                }).catch(function (err) {
                    console.error(err);
                    values = [Object.values(item.propertyText).map(col => { return {text: 'ERROR'}})];
                });
                content['table'] = {
                    // headers are automatically repeated if the table spans over multiple pages
                    // you can declare how many rows should be treated as headers
                    headerRows: 1,
                    widths: Object.values(item.propertyText).map(col => '*'), //[ '*', 'auto', 100],
                    body: [
                        header,
                        ...values
                    ]
                }
                resolve(content);
            } catch (err) {
                reject(err);
            }
        });
    }
}

function inTimeToExecute(hour) {
    return (hour >= 2 && hour <= 3);
}

const ReportSchedulingType = {
    none: 'none',
    day: 'day',
    week: 'week',
    month: 'month',
}

/** bSCADA (spec 029): the notes under a chart, when the server translations are not available */
const NOTES_EN = {
    'report-chart-not-found': "Chart '{{chart}}': its definition or its Repeater data line no longer exists.",
    'report-chart-timeout': "Chart '{{chart}}': the data took longer than the time per load and was not drawn.",
    'report-chart-failed': "Chart '{{chart}}': the data could not be loaded ({{reason}}).",
    'report-chart-cut': "Chart '{{chart}}': only the first {{count}} rows are drawn (Rows per load).",
    'report-chart-skipped': "Chart '{{chart}}': {{count}} rows were left out (no time or no number).",
    'report-chart-no-rows': "Chart '{{chart}}': no data in this period.",
    'report-chart-placeholder': "Chart '{{chart}}': the line '{{line}}' is a placeholder and has no tag in a report.",
    'report-chart-no-image': "Chart '{{chart}}': the image could not be drawn (plugin Chart image for Report).",
    'report-chart-plugin-outdated': "Chart '{{chart}}': update the plugin Chart image for Report on the Plugins page to draw this chart."
};

const ReportDateRangeType = {
    none: 'none',
    day: 'day',
    week: 'week',
    month: 'month',
}

module.exports = {
    create: function (property, runtime, deps) {
        return new Report(property, runtime, deps);
    },
    ReportSchedulingType: ReportSchedulingType
}
