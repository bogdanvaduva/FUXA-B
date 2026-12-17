'use strict';

/**
 * bSCADA: the rows of a Repeater data line, with the period and item parameters bound and the limits applied
 * (spec 028; moved here from api/daq by spec 029 ADR-001, so the PDF reports load the same rows as the views).
 * No Express, no request: who asks is given as `getProject` (the project a "FUXA Project DB" line reads).
 */

const reportParams = require('./report-params');
const repeaterUrl = require('./repeater-url');
const projectTables = require('./project-tables');

const REPORT_DEFAULTS = { maxRows: 10000, timeoutSec: 15 };   // as settings.default.js
const URL_LOAD_TIMEOUT_MS = 10000;

/** rows and time of one load (settings.reportMaxRows / reportTimeoutSec, server-settings ranges) */
function limits(settings) {
    settings = settings || {};
    const rows = Number(settings.reportMaxRows);
    const seconds = Number(settings.reportTimeoutSec);
    const maxRows = Number.isInteger(rows) && rows >= 100 && rows <= 1000000 ? rows : REPORT_DEFAULTS.maxRows;
    const timeoutSec = Number.isInteger(seconds) && seconds >= 1 && seconds <= 300 ? seconds : REPORT_DEFAULTS.timeoutSec;
    return { maxRows, timeoutMs: timeoutSec * 1000 };
}

function dialect(daqStorage, daq) {
    return (daqStorage && typeof daqStorage.sqlDialect === 'function') ? daqStorage.sqlDialect(daq) : 'sqlite';
}

/** the data set and its line; no line id: the first line */
function findLine(repeaters, repeaterId, lineId) {
    const repeater = (repeaters || []).find(r => r && r.id === repeaterId) || null;
    const line = repeater?.lines?.find(l => l.id === lineId) || (!lineId ? repeater?.lines?.[0] : null) || null;
    return { repeater, line };
}

/** 'db', 'url' (loaded by the server) or null when the server can't load the line */
function kindOf(line) {
    if (line && line.type === 'db' && line.daq && line.sql) {
        return 'db';
    }
    return repeaterUrl.isServerLine(line) ? 'url' : null;
}

/**
 * Run the SQL of a DB line on its storage:
 * - 'FUXA Project DB': the project given by getProject (already filtered and sanitized for who asks), as tables
 * - 'FUXA Project DB (PostgreSQL)': the PostgreSQL project database with the reader login
 * - else the DAQ storage or the FUXA App DB
 * options ({ params, timeoutMs }) only when given: the plain Repeater routes run without them
 */
async function queryLine(runtime, line, getProject, options) {
    const daqStorage = runtime.daqStorage;
    if (line.daq === daqStorage.PROJECT_DB_ID || line.daq === daqStorage.PROJECT_PG_ID) {
        const project = await getProject();
        let values = {};
        try {
            values = runtime.devices.getDevicesValues() || {};
        } catch (err) { }
        const tables = projectTables.toTables(project || {}, values);
        if (line.daq === daqStorage.PROJECT_PG_ID) {
            const prjstorage = require('./prjstorage');
            return options ? prjstorage.queryAsReader(line.sql, tables, options) : prjstorage.queryAsReader(line.sql, tables);
        }
        return options ? daqStorage.queryTables(tables, line.sql, options) : daqStorage.queryTables(tables, line.sql);
    }
    return options ? daqStorage.querySql(line.daq, line.sql, options) : daqStorage.querySql(line.daq, line.sql);
}

function _error(code, err) {
    const message = ((err && err.message) || err || code).toString();
    return { code, message };
}

/**
 * The rows of a line for a period (ms) and item fields: { rows, cut }, or a rejection { code, message } with
 * code 'not_found', 'timeout', 'query_error' or 'load_error'
 */
async function load(runtime, line, period, access) {
    const kind = kindOf(line);
    if (!kind) {
        throw _error('not_found', 'Repeater DB line or URL line loaded by the server not found');
    }
    period = period || {};
    const max = limits(runtime.settings);
    const item = reportParams.itemValues(period.item);
    let rows;
    if (kind === 'db') {
        const sqlDialect = dialect(runtime.daqStorage, line.daq);
        const compiled = reportParams.compile(line.sql, Object.assign({}, item, reportParams.periodValues(period.from, period.to, sqlDialect)), sqlDialect);
        try {
            rows = await queryLine(runtime, { daq: line.daq, sql: reportParams.wrapLimit(compiled.text, max.maxRows + 1) },
                (access && access.getProject) || (async () => ({})), { params: compiled.params, timeoutMs: max.timeoutMs });
        } catch (err) {
            throw _error(err && err.code === 'timeout' ? 'timeout' : 'query_error', err);
        }
    } else {
        const values = Object.assign({}, item, reportParams.periodValues(period.from, period.to, 'sqlite'));
        try {
            rows = await repeaterUrl.loadItems(Object.assign({}, line, { url: reportParams.substituteUrl(line.url, values) }),
                { timeoutMs: Math.min(URL_LOAD_TIMEOUT_MS, max.timeoutMs) });
        } catch (err) {
            throw _error(err && err.code === 'timeout' ? 'timeout' : 'load_error', err);
        }
    }
    rows = Array.isArray(rows) ? rows : [];
    const cut = rows.length > max.maxRows;
    return { rows: cut ? rows.slice(0, max.maxRows) : rows, cut };
}

/** getProject for the server itself (PDF reports): the whole project, credentials removed */
function serverProject(runtime) {
    return async () => {
        const project = await runtime.project.getProject(null, -1);
        return require('../../api/projects').sanitizeProjectForViewer(project || {}, -1);
    };
}

module.exports = {
    REPORT_DEFAULTS,
    URL_LOAD_TIMEOUT_MS,
    limits,
    dialect,
    findLine,
    kindOf,
    queryLine,
    load,
    serverProject
};
