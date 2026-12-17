/**
 *  Module to manage the DAQ datastore with daqnode
 */

'use strict';

const fs = require('fs');
const path = require('path');
const SqliteDB = require("./sqlite");
const InfluxDB = require("./influxdb");
const TDengine  =require("./tdengine");
const PostgreSQL = require("./postgresql");
const daqConnection = require("./daq-connection");
const CurrentStorage = require("./sqlite/currentstorage");
const projectTables = require('../project/project-tables');
const tableNames = require('./table-name');
const DaqQueue = require('./daq-queue');
const metrics = require('../metrics');
const sqlLimits = require('./sql-limits');
// var DaqNode = require('./daqnode');
var calculator = require('./calculator');
var utils = require('../utils');

/**
 * create() returns a DAQ storage with its own nodes (one per running project).
 * The body below is not indented to keep the history readable.
 */
function create() {


var daqStoreType;

var settings;
var logger;
var daqDB = {};                 // list of daqDB node: SQlite one pro device, influxDB only one
var daqQueues = {};             // write queue per daqDB node (spec 021): the drivers add, the queue writes in batches
var currentStorateDB;
var runtime;
var questDbModule = null;

function init(_settings, _log, _runtime) {
    settings = _settings;
    logger = _log;
    runtime = _runtime;
    logger.info("daqstorage: init successful!", true);
    logger.info("daqstorage: settings - " + JSON.stringify(utils.getLoggableSettings(settings)), true);
    currentStorateDB = CurrentStorage.create(_settings, _log);
}

function reset() {
    daqStoreType = _getDbType();
    if (daqConnection.status(settings) === 'fallback-sqlite') {
        logger.warn('daqstorage: the project storage is not PostgreSQL, the history is recorded in SQLite (DAQ "use the project\'s connection")');
    }
    for (var id in daqDB) {
        const node = daqDB[id];
        const queue = daqQueues[id];
        // the queued samples are written before the node closes (spec 021)
        (queue ? queue.close() : Promise.resolve()).then(() => node.close());
    }
    daqDB = {};
    daqQueues = {};
    logger.info("daqstorage reset!", true);
}

function addDaqNode(_id, fncgetprop) {
    var id = _id;
    const dbType = _getDbType();
    if (dbType === DaqStoreTypeEnum.influxDB || dbType === DaqStoreTypeEnum.influxDB18 || dbType === DaqStoreTypeEnum.TDengine || dbType === DaqStoreTypeEnum.questDB) {
        id = dbType;
    }
    if (dbType === DaqStoreTypeEnum.postgresql) {
        id = dbType;
    }
    // SQLite per-device DAQ table name ('' resolved to app-level / 'data')
    const isSqlite = !(id === DaqStoreTypeEnum.influxDB || id === DaqStoreTypeEnum.influxDB18 ||
        id === DaqStoreTypeEnum.TDengine || id === DaqStoreTypeEnum.questDB || id === DaqStoreTypeEnum.postgresql);
    const sqliteTable = isSqlite ? _sqliteTableName(_id) : undefined;
    if (!daqDB[id]) {
        if (id === DaqStoreTypeEnum.influxDB || id === DaqStoreTypeEnum.influxDB18) {
            daqDB[id] = InfluxDB.create(settings, logger, currentStorateDB);
        } else if(id === DaqStoreTypeEnum.TDengine){
            daqDB[id] = TDengine.create(settings, logger, currentStorateDB, runtime);
        } else if(id === DaqStoreTypeEnum.questDB){
            const QuestDB = _getQuestDbModule();
            if (QuestDB) {
                daqDB[id] = QuestDB.create(settings, logger, currentStorateDB, runtime);
            } else {
                logger.warn('daqstorage: QuestDB storage selected but package dependencies are not installed. Falling back to SQLite.');
                daqDB[id] = SqliteDB.create(settings, logger, id, currentStorateDB, _sqliteTableName(_id));
            }
        } else if (id === DaqStoreTypeEnum.postgresql) {
            daqDB[id] = PostgreSQL.create(settings, logger, currentStorateDB, runtime);
        } else {
            daqDB[id] = SqliteDB.create(settings, logger, id, currentStorateDB, sqliteTable);
        }
    } else if (isSqlite && typeof daqDB[id].setDataTableName === 'function') {
        // per-device DAQ table changed (e.g. device edited): switch table on the existing node
        daqDB[id].setDataTableName(sqliteTable);
    }
    daqDB[id].setCall(fncgetprop);
    if (!daqQueues[id] || daqQueues[id].node !== daqDB[id]) {
        daqQueues[id] = DaqQueue.create({ node: daqDB[id], settings: settings, logger: logger, metrics: metrics });
        daqQueues[id].node = daqDB[id];
    }
    return daqQueues[id].add;
}

function getNodeValues(tagid, fromts, tots) {
    return new Promise(function (resolve, reject) {
        var daqnode = _getDaqNode(tagid);
        if (daqnode) {
            resolve(daqnode.getDaqValue(tagid, fromts, tots));
        } else {
            resolve([]);
        }
    });
}

/**
 * Return tags values,
 * if with options then return function array [{DD/MM/YYYY mm:HH, ...values}]
 * else for chart object {tagId} [{Date, value}]
 * @param {*} tagsid
 * @param {*} fromts
 * @param {*} tots
 * @param {*} options
 * @returns
 */
function getNodesValues(tagsid, fromts, tots, options) {
    return new Promise(async function (resolve, reject) {
        try {
            var dbfncs = [];
            for (let i = 0; i < tagsid.length; i++) {
                dbfncs.push(await getNodeValues(tagsid[i], fromts, tots));
            }
            Promise.all(dbfncs).then(values => {
                if (!values || values.length < 1) {    // (0)[]
                    resolve(['', ...tagsid.map(col => '')]);
                } else if (options) {
                    let calcValues = [];
                    for (let idx = 0 ; idx < values.length; idx++) {
                        if (options.functions[idx]) {
                            calcValues.push(calculator.getFunctionValues(values[idx], fromts, tots, options.functions[idx], options.interval, options.formats[idx]));
                        } else {
                            calcValues.push(calculator.getFunctionValues(values[idx], fromts, tots));
                        }
                    }
                    let keys = Object.keys(calcValues[0]).map(ts => Number(ts));
                    let mergeValues = Object.keys(calcValues[0]).map(ts => [utils.getFormatDate(new Date(Number(ts))), _getValue(calcValues[0][ts])]);
                    for (let x = 1; x < calcValues.length; x++) {
                        let y = 0;
                        keys.forEach(k => {
                            mergeValues[y++].push(_getValue(calcValues[x][k]));
                        });
                    }
                    resolve(mergeValues);
                } else {
                    var result = {};
                    for (let i = 0; i < tagsid.length; i++) {
                        result[tagsid[i]] = values[i].map(v => { return { x: new Date(v.dt), y: v.value} });
                        result[tagsid[i]].push({ x: new Date(tots), y: null});
                        result[tagsid[i]].unshift({ x: new Date(fromts), y: null});
                    }
                    resolve(result);
                }
            }).catch(reject);
        } catch (err) {
            reject(['ERR', ...tagsid.map(col => 'ERR')]);
        }
    });
}

function checkRetention() {
    return new Promise(async function (resolve, reject) {
        if (settings.daqstore && _getDbType() === DaqStoreTypeEnum.SQlite && settings.daqstore.retention !== 'none') {
            try {
                // on the fallback from PostgreSQL (spec 005) no retention may be set: one year, never "older than today"
                const retention = settings.daqstore.retention || (daqConnection.status(settings) === 'fallback-sqlite' ? 'year1' : settings.daqstore.retention);
                SqliteDB.checkRetention(utils.getRetentionLimit(retention), settings.dbDir,
                (fileDeleted) => {
                    logger.info(`daqstorage.checkRetention file ${fileDeleted} removed`);
                },
                (err) => {
                    logger.error(`daqstorage.checkRetention remove file failed! ${err}`);
                });
            } catch (err) {
                logger.error(err);
            }
        }
        logger.info(`daqstorage.checkRetention processed`);
        resolve();
    });
}

/**
 * Return the DAQ storages that can run SQL queries: SQLite one pro device, PostgreSQL only one
 */
const APP_DB_ID = '@app';
const PROJECT_DB_ID = '@project';           // project tables of the selected project storage (sanitized)
const PROJECT_PG_ID = '@project-pg';        // the PostgreSQL project database, with the reader login

function getSqlNodes() {
    const devices = runtime?.project?.getDevices() || {};
    const nodes = Object.keys(daqDB).filter(id => typeof daqDB[id].query === 'function').map(id => ({
        id: id,
        name: devices[id]?.name || id,
        type: _getDbType()
    }));
    nodes.push({ id: APP_DB_ID, name: 'FUXA App DB', type: 'SQLite' });
    const storage = settings?.storage || {};
    // the project of the selected project storage, with its SQL syntax
    if (storage.type === 'postgres') {
        nodes.push({ id: PROJECT_PG_ID, name: 'FUXA Project DB', type: 'PostgreSQL' });
    } else {
        nodes.push({ id: PROJECT_DB_ID, name: 'FUXA Project DB', type: 'SQLite' });
    }
    return nodes;
}

/**
 * Read-only query on the FUXA application databases:
 * the alarm state (table alarms) and history (table chronicle) of the running project,
 * from the project storage (spec 007; the old alarms.fuxap.db file is no longer written),
 * with the existing ones of notifications.fuxap.db, recipes.db and scheduler.db attached
 * as 'notifications', 'recipes', 'scheduler'.
 * plus the temporary table 'devices' with the devices of the running project (without credentials):
 * id, name, type, enabled, polling, address, port, slaveid, tags (count), status, tagList (JSON object of the tags by name).
 * users, apikeys and project are not exposed (passwords, credentials), other ATTACH are blocked
 */
/**
 * The SQL names the table (any mention counts: a false positive only loads rows not needed)
 */
function _namesTable(sql, table) {
    return new RegExp('\\b' + table + '\\b', 'i').test(String(sql || ''));
}

async function _queryAppDb(sql, options) {
    const sqlite3 = require('sqlite3').verbose();
    const prjstorage = require('../project/prjstorage');
    const attach = [['notifications', 'notifications.fuxap.db'], ['recipes', 'recipes.db'], ['scheduler', 'scheduler.db']]
        .map(([name, file]) => [name, path.join(settings.workDir, file)])
        .filter(([, file]) => fs.existsSync(file));
    // the alarm tables are copied only when the query names them: the whole alarm history of
    // the project would otherwise be read for every query of devices, recipes or scheduler
    const stateRows = _namesTable(sql, 'alarms') ? await prjstorage.getAlarmState() : [];
    const chronicleRows = _namesTable(sql, 'chronicle') ? await prjstorage.getAlarmHistory(0, Number.MAX_SAFE_INTEGER) : [];
    const db = new sqlite3.Database(':memory:');
    const run = (statement, params = []) => new Promise((resolve, reject) =>
        db.run(statement, params, err => err ? reject(err) : resolve()));
    const all = (statement, params = []) => new Promise((resolve, reject) =>
        db.all(statement, params, (err, rows) => err ? reject(err) : resolve(rows)));
    try {
        // no further ATTACH from the query (e.g. users.fuxap.db)
        db.configure('limit', sqlite3.LIMIT_ATTACHED, attach.length);
        await run('CREATE TABLE alarms (nametype TEXT, type TEXT, status TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER)');
        await run('CREATE TABLE chronicle (Sn INTEGER, nametype TEXT, type TEXT, status TEXT, text TEXT, grp TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, userack TEXT, value TEXT)');
        const insertState = db.prepare('INSERT INTO alarms (nametype, type, status, ontime, offtime, acktime) VALUES (?, ?, ?, ?, ?, ?)');
        stateRows.forEach(row => insertState.run([row.nametype, row.type, row.status, row.ontime, row.offtime, row.acktime]));
        await new Promise((resolve, reject) => insertState.finalize(err => err ? reject(err) : resolve()));
        const insertChronicle = db.prepare('INSERT INTO chronicle (Sn, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        chronicleRows.forEach(row => insertChronicle.run([row.sn, row.nametype, row.type, row.status, row.text, row.grp, row.ontime, row.offtime, row.acktime, row.userack, row.value]));
        await new Promise((resolve, reject) => insertChronicle.finalize(err => err ? reject(err) : resolve()));
        for (const [name, file] of attach) {
            await run(`ATTACH DATABASE ? AS ${name}`, [file]);
        }
        await _fillAppDevices(db);
        await run('PRAGMA query_only = ON');
        // bSCADA: bound values and time limit of a chart load (spec 028)
        const rows = options ? await sqlLimits.sqliteAll(db, sql, options) : await all(sql);
        db.close();
        return _parseJsonValues(rows);
    } catch (err) {
        db.close();
        throw err;
    }
}

/**
 * Run a read-only SQL query on the DAQ storage with the given id
 */
function _fillAppDevices(db) {
    const devices = runtime?.project?.getDevices() || {};
    let status = {};
    try {
        status = runtime?.devices?.getDevicesStatus() || {};
    } catch (err) { }
    let values = {};
    try {
        values = runtime?.devices?.getDevicesValues() || {};
    } catch (err) { }
    const rows = Object.values(devices).map(dev => [
        dev.id, dev.name, dev.type, dev.enabled ? 1 : 0, dev.polling ?? null,
        dev.property?.address ?? null, dev.property?.port ?? null, dev.property?.slaveid ?? null,
        Object.keys(dev.tags || {}).length,
        (typeof status[dev.id] === 'string' ? status[dev.id] : status[dev.id]?.status) ?? null,
        JSON.stringify(projectTables.deviceTagList(dev, values[dev.id] || {}))
    ]);
    const exec = (sql, params = []) => new Promise((resolve, reject) => db.run(sql, params, err => err ? reject(err) : resolve()));
    return exec('CREATE TEMP TABLE devices (id TEXT, name TEXT, type TEXT, enabled INTEGER, polling INTEGER, address TEXT, port TEXT, slaveid TEXT, tags INTEGER, status TEXT, tagList TEXT)')
        .then(() => rows.reduce((p, row) => p.then(() => exec('INSERT INTO temp.devices VALUES (?,?,?,?,?,?,?,?,?,?,?)', row)), Promise.resolve()));
}

/**
 * JSON text values of the App DB rows (e.g. devices.tagList, json_object(...)) returned as objects
 */
function _parseJsonValues(rows) {
    (rows || []).forEach(row => Object.keys(row).forEach(key => {
        const value = row[key];
        if (typeof value === 'string' && /^\s*[\[{]/.test(value)) {
            try {
                row[key] = JSON.parse(value);
            } catch (err) { }
        }
    }));
    return rows;
}

/**
 * Read-only query on the given tables { <table>: [{ name, value }] } loaded in a temporary in-memory
 * SQLite database (columns name, value), no ATTACH: nothing else is readable
 */
/**
 * The columns of a table for queryTables: id, name, value and the other row keys (valid SQL names, a key that
 * differs only in case from a previous one is skipped as SQLite column names are case insensitive)
 */
function _tableColumns(rows) {
    const columns = ['id', 'name', 'value'];
    const seen = new Set(columns);
    rows.forEach(row => Object.keys(row || {}).forEach(key => {
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !seen.has(key.toLowerCase())) {
            seen.add(key.toLowerCase());
            columns.push(key);
        }
    }));
    return columns;
}

function _sqlValue(value) {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value === 'boolean') {
        return value ? 1 : 0;
    }
    if (typeof value === 'object') {
        return JSON.stringify(value);
    }
    return value;
}

/**
 * Run a read-only SQL query on tables in a temporary in-memory SQLite database
 * @param {*} tables { <table>: [{ <column>: <value> }] }, objects are stored as JSON text
 * @param {*} sql the query
 */
function queryTables(tables, sql, options) {
    const sqlite3 = require('sqlite3').verbose();
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(':memory:', (err) => {
            if (err) {
                return reject(err);
            }
            const fail = (err) => {
                db.close();
                reject(err);
            };
            db.configure('limit', sqlite3.LIMIT_ATTACHED, 0);
            db.serialize(() => {
                db.run('BEGIN');
                Object.keys(tables || {}).forEach(table => {
                    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
                        return;
                    }
                    const rows = tables[table] || [];
                    const columns = _tableColumns(rows);
                    db.run(`CREATE TABLE ${table} (${columns.map(c => `"${c}"`).join(', ')})`);
                    const insert = db.prepare(`INSERT INTO ${table} (${columns.map(c => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
                    rows.forEach(row => insert.run(columns.map(c => _sqlValue(row[c]))));
                    insert.finalize();
                });
                db.run('COMMIT', (err) => {
                    if (err) {
                        return fail(err);
                    }
                    // read only from here: a query that writes or attaches fails
                    db.run('PRAGMA query_only = ON', (err) => {
                        if (err) {
                            return fail(err);
                        }
                        if (options) {
                            // bSCADA: bound values and time limit of a chart load (spec 028)
                            sqlLimits.sqliteAll(db, sql, options).then(rows => {
                                db.close();
                                resolve(_parseJsonValues(rows));
                            }, err => {
                                db.close();
                                reject(err);
                            });
                            return;
                        }
                        db.all(sql, (err, rows) => {
                            db.close();
                            err ? reject(err) : resolve(_parseJsonValues(rows));
                        });
                    });
                });
            });
        });
    });
}

function querySql(id, sql, options) {
    if (id === APP_DB_ID) {
        return options ? _queryAppDb(sql, options) : _queryAppDb(sql);
    }
    const node = daqDB[id];
    if (!node || typeof node.query !== 'function') {
        return Promise.reject(new Error(`DAQ storage '${id}' not found or without SQL support`));
    }
    return options ? node.query(sql, options) : node.query(sql);
}

/**
 * bSCADA: the SQL dialect of a storage that runs Repeater queries (spec 028): 'postgres' or 'sqlite'
 */
function sqlDialect(id) {
    if (id === PROJECT_PG_ID) {
        return 'postgres';
    }
    const node = daqDB[id];
    return (node && node.sqlDialect === 'postgres') ? 'postgres' : 'sqlite';
}

function getCurrentStorageFnc() {
    return currentStorateDB.getValuesByDeviceId;
}

function _getDaqNode(tagid) {
    var nodes = Object.values(daqDB);
    for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].getDaqMap(tagid)[tagid]) {
            return nodes[i];
        }
    }
}

/**
 * SQLite DAQ data table name for a device:
 * per-device `daqSettings.tableName`, else app-level `daqstore.tableName`, else 'data'.
 */
function _sqliteTableName(id) {
    return tableNames.getDeviceTableName(runtime, id, logger)
        || tableNames.getAppTableName(settings, logger)
        || 'data';
}

function _getDbType() {
    // PostgreSQL with the project's connection while the project storage isn't PostgreSQL: SQLite (spec 005)
    return daqConnection.effectiveType(settings);
}

function _getQuestDbModule() {
    if (questDbModule) {
        return questDbModule;
    }
    try {
        questDbModule = require("./questdb");
    } catch (err) {
        questDbModule = null;
        logger.warn(`daqstorage: QuestDB module unavailable (${err.message})`);
    }
    return questDbModule;
}

var DaqStoreTypeEnum = {
    SQlite: 'SQlite',
    influxDB: 'influxDB',
    influxDB18: 'influxDB18',
    TDengine: 'TDengine',
    questDB: 'questDB',
    postgresql: 'postgresql'
}

function _getValue(value) {
    if (value == Number.MAX_VALUE || value === utils.SMALLEST_NEGATIVE_INTEGER || value == null) {
        return '';
    }
    return value.toString();
}

var daqstorage = {
    init: init,
    reset: reset,
    addDaqNode: addDaqNode,
    getNodeValues: getNodeValues,
    getNodesValues: getNodesValues,
    checkRetention: checkRetention,
    getCurrentStorageFnc: getCurrentStorageFnc,
    getSqlNodes: getSqlNodes,
    querySql: querySql,
    queryTables: queryTables,
    sqlDialect: sqlDialect,
    PROJECT_DB_ID: PROJECT_DB_ID,
    PROJECT_PG_ID: PROJECT_PG_ID,
};

return daqstorage;
}

// the instance of the open project; project runtimes call create() (docs/specs/002-project-runtimes)
module.exports = create();
module.exports.create = create;
