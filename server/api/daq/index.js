/**
 * 'api/daq': DAQ API to GET/POST storage daq data
 */

var express = require("express");
const authJwt = require('../jwt-helper');
const utils = require('../../runtime/utils');
const projectTables = require('../../runtime/project/project-tables');
const prjstorage = require('../../runtime/project/prjstorage');
const projectsApi = require('../projects');
const tagPermission = require('../../runtime/devices/tag-permission');
const navigationRows = require('../../runtime/project/navigation-rows');
const repeaterUrl = require('../../runtime/project/repeater-url');
const reportParams = require('../../runtime/project/report-params');

const TIME_CHUNK_SIZE = 6 * 60 * 60 * 1000;
const MAX_TIME_CHUNKS = 744; // Maximum history range: 186 days
const TEST_MAX_ROWS = 20;
const REPORT_DEFAULTS = { maxRows: 10000, timeoutSec: 15 };   // spec 028, as settings.default.js
const URL_LOAD_TIMEOUT_MS = 10000;

var runtime;
var secureFnc;
var checkGroupsFnc;

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function () {
        var daqApp = express();
        daqApp.use(function (req, res, next) {
            if (!runtime.project) {
                res.status(404).end();
            } else {
                next();
            }
        });
        
        /**
         * GET daq data
         * Take from daq storage data and reply 
         */
         daqApp.get("/api/daq", secureFnc, function(req, res) {
            try {
                if (req.query && req.query.query) {
                    var query = JSON.parse(req.query.query);
                    const maxSids = 100;
                    if (!query || !Array.isArray(query.sids) || query.sids.length > maxSids) {
                        return res.status(400).json({
                            error: "invalid_query",
                            message: `sids must be an array containing at most ${maxSids} items`
                        });
                    }
                    // Not authorized tags are returned empty (no error, to keep the UI stable),
                    // the client is informed by header to notify the user
                    // (only if tag permission is configured, otherwise null and as before)
                    let unauthorizedSids = null;
                    if (tagPermission.isActive()) {
                        const denied = tagPermission.createDenied();
                        denied.read = tagPermission.getDeniedRead(checkGroupsFnc(req), query.sids);
                        tagPermission.setResponseHeader(res, denied);
                        unauthorizedSids = denied.read.size ? denied.read : null;
                    }
                    const isCurrentValues = query.to === query.from;
                    if (!Number.isFinite(query.from) || !Number.isFinite(query.to) ||
                        (!isCurrentValues && (query.from >= query.to ||
                            query.to - query.from > TIME_CHUNK_SIZE * MAX_TIME_CHUNKS))) {
                        return res.status(400).json({
                            error: "invalid_query",
                            message: "invalid DAQ time range (maximum history range is 186 days)"
                        });
                    }

                    var dbfncs = [];
                    if (isCurrentValues) {
                        for (let i = 0; i < query.sids.length; i++) {
                            dbfncs.push(unauthorizedSids?.has(query.sids[i]) ? [] : [runtime.devices.getTagValue(query.sids[i], true)]);
                        }
                    }
                    if (query.to === query.from) {  // current values
                        res.json(dbfncs);
                    } else {
                        const timeChunks = utils.chunkTimeRange(query.from, query.to, TIME_CHUNK_SIZE);
                        (async () => {
                            const values = [];
                            // Process one tag and time chunk at a time to avoid concurrent
                            // unbounded SQLite result materialization across tags.
                            for (const sid of query.sids) {
                                const tagValues = [];
                                if (unauthorizedSids?.has(sid)) {
                                    values.push(tagValues);
                                    continue;
                                }
                                for (let chunkIndex = 0; chunkIndex < timeChunks.length; chunkIndex++) {
                                    const chunk = timeChunks[chunkIndex];
                                    // Storage ranges are inclusive; advance later chunks by 1 ms
                                    // so samples on a boundary are not returned twice.
                                    const chunkStart = chunkIndex === 0 ? chunk.start : chunk.start + 1;
                                    const chunkValues = await runtime.daqStorage.getNodeValues(sid, chunkStart, chunk.end);
                                    for (const value of chunkValues) {
                                        tagValues.push(value);
                                    }
                                }
                                values.push(tagValues);
                            }
                            res.json(values);
                        })().catch(reason => {
                            if (reason && reason.stack) {
                                runtime.logger.error(`api get daq: Not Found!: ${reason.stack}`);
                                res.status(400).json({error:"unexpected_error", message: reason.stack});
                            } else {
                                runtime.logger.error(`api get daq: Not Found!: ${reason}`);
                                res.status(400).json({error:"unexpected_error", message: reason});
                            }
                        });
                    }
                } else {
                    res.status(404).end();
                    runtime.logger.error("api get daq: Not Found!");
                }
            } catch (err) {
                if (err instanceof RangeError && err.message === 'DAQ time range cannot be safely chunked') {
                    return res.status(400).json({
                        error: 'invalid_query',
                        message: err.message
                    });
                }
                if (err && err.code) {
                    res.status(400).json({error:err.code, message: err.message});
                } else {
                    res.status(400).json({error:"unexpected_error", message:err.toString()});
                }
                runtime.logger.error("api get daq: " + err.message);
            }
        });
        /**
         * GET the DAQ storages that can run SQL queries (used by the Repeater data)
         */
        daqApp.get("/api/daq/sql/nodes", secureFnc, function (req, res) {
            try {
                res.json(runtime.daqStorage.getSqlNodes());
            } catch (err) {
                runtime.logger.error("api get daq sql nodes: " + err.message);
                res.status(400).json({ error: "unexpected_error", message: err.toString() });
            }
        });

        /**
         * GET the rows of a Repeater data line of type DB, the SQL is taken from the saved project
         * (not from the request) and runs read-only
         */
        daqApp.get("/api/daq/sql/repeater", secureFnc, function (req, res) {
            const repeater = (runtime.project.getRepeaters() || []).find(r => r.id === req.query.repeater);
            const line = repeater?.lines?.find(l => l.id === req.query.line) || (!req.query.line ? repeater?.lines?.[0] : null);
            if (!line || line.type !== 'db' || !line.daq || !line.sql) {
                return res.status(404).json({ error: "not_found", message: "Repeater DB data line not found" });
            }
            // line permission (spec 014) and the line of the layout navigation (spec 015: the rows of the menu
            // items the requester may not open are dropped here), shared with the other line routes
            const access = _lineAccess(req, res, repeater, line, 'api get daq sql repeater');
            if (!access) {
                return;
            }
            _queryRepeaterLine(req, line).then(rows => {
                if (access.navigation) {
                    rows = navigationRows.filterRows(rows, context => !!runtime.checkPermission(access.permission, context).enabled);
                }
                res.json(rows);
            }).catch(err => {
                runtime.logger.error(`api get daq sql repeater: ${err.message || err}`);
                res.status(400).json({ error: "query_error", message: (err.message || err).toString() });
            });
        });

        /**
         * GET the items of a Repeater URL line loaded by the server (spec 019, line.url_server): the URL is
         * taken from the saved project, the line permission and the navigation filter apply as for DB lines
         */
        daqApp.get("/api/daq/url/repeater", secureFnc, function (req, res) {
            const repeater = (runtime.project.getRepeaters() || []).find(r => r.id === req.query.repeater);
            const line = repeater?.lines?.find(l => l.id === req.query.line) || (!req.query.line ? repeater?.lines?.[0] : null);
            if (!repeaterUrl.isServerLine(line)) {
                return res.status(404).json({ error: "not_found", message: "Repeater URL data line loaded by the server not found" });
            }
            const access = _lineAccess(req, res, repeater, line, 'api get daq url repeater');
            if (!access) {
                return;
            }
            repeaterUrl.loadItems(line).then(items => {
                if (access.navigation) {
                    items = navigationRows.filterRows(items, context => !!runtime.checkPermission(access.permission, context).enabled);
                }
                res.json(items);
            }).catch(err => {
                runtime.logger.error(`api get daq url repeater '${line.name || line.id}': ${err.message || err}`);
                res.status(502).json({ error: "load_error", message: (err.message || err).toString() });
            });
        });

        /**
         * POST a Repeater DB query to test it in the editor before saving { daq, sql } (admin only),
         * it runs like the saved line (same read-only rules), the result is limited to the first rows
         */
        daqApp.post("/api/daq/sql/test", secureFnc, function (req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api post daq sql test: Tocken Expired");
                return;
            }
            if (!authJwt.haveAdminPermission(permission)) {
                runtime.logger.error("api post daq sql test: Unauthorized");
                return res.status(401).json({ error: "unauthorized_error", message: "Unauthorized!" });
            }
            const line = { daq: req.body?.daq, sql: req.body?.sql };
            if (typeof line.daq !== 'string' || !line.daq || typeof line.sql !== 'string' || !line.sql.trim()) {
                return res.status(400).json({ error: "invalid_request", message: "daq and sql are required" });
            }
            // spec 028: the SQL of a line that feeds a chart, with its parameters (period: the last 24 h, no item)
            let names = null;
            let options;
            if (req.body?.report === true) {
                const limits = _reportLimits();
                const dialect = _sqlDialect(line.daq);
                const now = Date.now();
                const compiled = reportParams.compile(line.sql, reportParams.periodValues(now - 24 * 3600 * 1000, now, dialect), dialect);
                names = compiled.names;
                line.sql = reportParams.wrapLimit(compiled.text, limits.maxRows + 1);
                options = { params: compiled.params, timeoutMs: limits.timeoutMs };
            }
            _queryRepeaterLine(req, line, options).then(rows => {
                rows = rows || [];
                const result = { count: rows.length, rows: rows.slice(0, TEST_MAX_ROWS) };
                if (names) {
                    result.params = names;
                }
                res.json(result);
            }).catch(err => {
                res.status(400).json({ error: "query_error", message: (err.message || err).toString() });
            });
        });

        /**
         * POST the rows of a Repeater data line for a Chart or Graph (spec 028, ADR-003): the line of the saved
         * project (never SQL or a URL of the request) with the period and the item fields as bound parameters,
         * cut at settings.reportMaxRows and stopped after settings.reportTimeoutSec
         * body { repeater, line, from, to, item } -> { rows, count, cut }
         */
        daqApp.post("/api/daq/repeater/rows", secureFnc, function (req, res) {
            const body = (req.body && typeof req.body === 'object') ? req.body : {};
            const repeater = (runtime.project.getRepeaters() || []).find(r => r.id === body.repeater);
            const line = repeater?.lines?.find(l => l.id === body.line) || (!body.line ? repeater?.lines?.[0] : null);
            const isDb = !!(line && line.type === 'db' && line.daq && line.sql);
            if (!isDb && !repeaterUrl.isServerLine(line)) {
                return res.status(404).json({ error: "not_found", message: "Repeater DB line or URL line loaded by the server not found" });
            }
            const access = _lineAccess(req, res, repeater, line, 'api post daq repeater rows');
            if (!access) {
                return;
            }
            const limits = _reportLimits();
            const item = reportParams.itemValues(body.item);
            let load;
            if (isDb) {
                const dialect = _sqlDialect(line.daq);
                const compiled = reportParams.compile(line.sql, Object.assign({}, item, reportParams.periodValues(body.from, body.to, dialect)), dialect);
                load = _queryRepeaterLine(req, { daq: line.daq, sql: reportParams.wrapLimit(compiled.text, limits.maxRows + 1) },
                    { params: compiled.params, timeoutMs: limits.timeoutMs });
            } else {
                const values = Object.assign({}, item, reportParams.periodValues(body.from, body.to, 'sqlite'));
                load = repeaterUrl.loadItems(Object.assign({}, line, { url: reportParams.substituteUrl(line.url, values) }),
                    { timeoutMs: Math.min(URL_LOAD_TIMEOUT_MS, limits.timeoutMs) }).then(items => Array.isArray(items) ? items : []);
            }
            load.then(rows => {
                rows = rows || [];
                const cut = rows.length > limits.maxRows;
                if (cut) {
                    rows = rows.slice(0, limits.maxRows);
                }
                if (access.navigation) {
                    rows = navigationRows.filterRows(rows, context => !!runtime.checkPermission(access.permission, context).enabled);
                }
                res.json({ rows, count: rows.length, cut });
            }).catch(err => {
                const message = ((err && err.message) || err || 'error').toString();
                runtime.logger.error(`api post daq repeater rows '${line.name || line.id}': ${message}`);
                if (err && err.code === 'timeout') {
                    return res.status(504).json({ error: "timeout", message });
                }
                res.status(isDb ? 400 : 502).json({ error: isDb ? "query_error" : "load_error", message });
            });
        });
        return daqApp;
    }
}

/**
 * Run the SQL of a Repeater DB line on its storage:
 * - 'FUXA Project DB': the project of the selected project storage as the requester gets it (views filtered by
 *   permission), without credentials (same sanitizer as /api/project for viewers, also for admins), as tables
 * - 'FUXA Project DB (PostgreSQL)': the PostgreSQL project database with the reader login
 * - else the DAQ storage or the FUXA App DB
 */
async function _queryRepeaterLine(req, line, options) {
    const daqStorage = runtime.daqStorage;
    if (line.daq === daqStorage.PROJECT_DB_ID || line.daq === daqStorage.PROJECT_PG_ID) {
        const permission = checkGroupsFnc(req);
        const project = await runtime.project.getProject(req.userId, permission);
        const sanitized = projectsApi.sanitizeProjectForViewer(project || {}, permission);
        let values = {};
        try {
            values = runtime.devices.getDevicesValues() || {};
        } catch (err) { }
        const tables = projectTables.toTables(sanitized, values);
        if (options) {
            // spec 028: bound values and time limit of a chart load
            return (line.daq === daqStorage.PROJECT_PG_ID) ? prjstorage.queryAsReader(line.sql, tables, options) : daqStorage.queryTables(tables, line.sql, options);
        }
        return (line.daq === daqStorage.PROJECT_PG_ID) ? prjstorage.queryAsReader(line.sql, tables) : daqStorage.queryTables(tables, line.sql);
    }
    return options ? daqStorage.querySql(line.daq, line.sql, options) : daqStorage.querySql(line.daq, line.sql);
}

/**
 * The access to the rows of a Repeater line (spec 014, 015, 019, 028): false when answered (expired token,
 * 403 of the line permission), else { permission, navigation } (navigation: the line of the layout menu, whose
 * rows are filtered per requester)
 */
function _lineAccess(req, res, repeater, line, logName) {
    const permission = checkGroupsFnc(req);
    if (res.statusCode === 403 || res.headersSent) {
        return false;
    }
    // unconfigured lines stay unrestricted (legacy behavior)
    if ((line.permission || line.permissionRoles) && runtime.checkPermission) {
        if (!runtime.checkPermission(permission, line).enabled) {
            runtime.logger.error(`${logName}: Unauthorized`);
            res.status(403).json({ error: "unauthorized_error", message: "Unauthorized!" });
            return false;
        }
    }
    const layout = runtime.project.getLayout ? runtime.project.getLayout() : null;
    const navigation = !!runtime.checkPermission && navigationRows.isNavigationLine(layout, repeater, line);
    return { permission, navigation };
}

/** spec 028: rows and time of a chart load (settings.reportMaxRows / reportTimeoutSec, server-settings ranges) */
function _reportLimits() {
    const settings = runtime.settings || {};
    const rows = Number(settings.reportMaxRows);
    const seconds = Number(settings.reportTimeoutSec);
    const maxRows = Number.isInteger(rows) && rows >= 100 && rows <= 1000000 ? rows : REPORT_DEFAULTS.maxRows;
    const timeoutSec = Number.isInteger(seconds) && seconds >= 1 && seconds <= 300 ? seconds : REPORT_DEFAULTS.timeoutSec;
    return { maxRows, timeoutMs: timeoutSec * 1000 };
}

function _sqlDialect(daq) {
    const daqStorage = runtime.daqStorage;
    return (daqStorage && typeof daqStorage.sqlDialect === 'function') ? daqStorage.sqlDialect(daq) : 'sqlite';
}
