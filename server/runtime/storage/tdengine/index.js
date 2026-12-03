'use strict'

let { options, connect } = require("@tdengine/rest");
let utils = require('../../utils');
const tableNames = require('../table-name');

function quoteTdIdentifier(value) {
    return '`' + String(value).replace(/`/g, '``') + '`';
}

const TABLE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function escapeTdString(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/'/g, "''");
}

function TDengine(_settings, _log, _currentStorage, _runtime) {
    let settings = _settings;               // Application settings
    const logger = _log;                      // Application logger
    const currentStorage = _currentStorage;  // Database to set the last value (current)
    let runtime = _runtime;                 // Runtime (to resolve per-device DAQ tables)
    const database = settings.daqstore.database || 'fuxa';
    const databaseRef = quoteTdIdentifier(database);
    const defaultSuperTable = sanitizeTdTable(settings.daqstore.tableName) || 'meters'; // app-level table
    let conn;

    this.setCall = function (_fncGetProp) {
        fncGetTagProp = _fncGetProp;
        return this.addDaqValues;
    }
    var fncGetTagProp = null;

    this.init = async function () {
        let connOpt = Object.assign({}, options, settings.daqstore)
        connOpt.user = settings.daqstore.credentials.username;
        connOpt.passwd = settings.daqstore.credentials.password;
        conn = connect(connOpt);
        //create database
        const cursor = conn.cursor();
        try {
            //TODO add retention
            let res = await cursor.query(`CREATE DATABASE IF NOT EXISTS ${databaseRef} `);
            res = await cursor.query(`CREATE STABLE IF NOT EXISTS ${databaseRef}.${quoteTdIdentifier(defaultSuperTable)} (dt TIMESTAMP,tag_id VARCHAR(200), tag_value BINARY(20)) TAGS (device_id VARCHAR(200),device_name BINARY(256) )`);

        } catch (error) {
            console.error(error);
        }

    }

    this.addDaqValues = async function (tagsValues, deviceName, deviceId) {
        var dataToRestore = [];
        const cursor = conn.cursor();
        // supertable for this device (per-device `daqSettings.tableName`, else app-level table, default 'meters')
        const superTableRef = superTableRefFor(deviceId);
        // create the per-device supertable if missing
        try {
            await cursor.query(`CREATE STABLE IF NOT EXISTS ${superTableRef} (dt TIMESTAMP,tag_id VARCHAR(200), tag_value BINARY(20)) TAGS (device_id VARCHAR(200),device_name BINARY(256) )`);
        } catch (err) {
            logger.error(`daq create stable error ${err}`);
        }
        for (const tagid in tagsValues) {
            let tag = tagsValues[tagid];
            if (!tag.daq || utils.isNullOrUndefined(tag.value) || Number.isNaN(tag.value)) {
                if (tag.daq.restored) {
                    dataToRestore.push({ id: tag.id, deviceId: deviceId, value: tag.value });
                }
                if (!tag.daq.enabled) {
                    continue;
                }
            }
            const safeDeviceId = quoteTdIdentifier(deviceId);
            const safeDeviceTag = escapeTdString(deviceId);
            const safeDeviceName = escapeTdString(deviceName);
            const safeTagId = escapeTdString(tagid);
            const safeTagValue = escapeTdString(tag.value);
            let insertSql = `INSERT INTO ${databaseRef}.${safeDeviceId} USING ${superTableRef} TAGS('${safeDeviceTag}','${safeDeviceName}')
                             VALUES (NOW, '${safeTagId}', '${safeTagValue}')`;
            //async

            cursor.query(insertSql).then((rst) => {
                //logger.info("addDaqValues",rst)
                if (0 !== rst.getErrCode()) {
                    logger.error(`daq addValue error[${rst.getErrCode()}]: ${rst.getErrStr()}`);
                }
            }).catch((err) => {
                logger.error(`daq addValue error ${err}`);
            })
        }

        if (dataToRestore.length && currentStorage) {
            currentStorage.setValues(dataToRestore);
        }
    }

    this.getDaqValue = function (tagid, fromts, tots) {
        return new Promise(function (resolve, reject) {
            const cursor = conn.cursor()
            let data = []
            //add by J, the tagid is missed in the sql, should be one of the filter condition
            const safeTagId = escapeTdString(tagid);
            cursor.query(`SELECT CAST(dt as BIGINT) as dt, tag_value
                          FROM ${superTableRefForTag(tagid)}
                            WHERE tag_id = '${safeTagId}'
                            and dt >= ${Number(fromts)}
                            and dt < ${Number(tots)} `).then((result) => {
                // logger.debug(result)
                result.getData().forEach((row) => {
                    data.push({ dt: row[0], value: row[1] })
                })
                resolve(data)
            }).catch((error) => {
                logger.error(`TDengine-getDaqValue failed! ${error}`)
                reject(error)
            })
        })
    }

    // supertable reference for a device (per-device `daqSettings.tableName`, else app-level table, default 'meters')
    function superTableRefFor(deviceId) {
        const base = sanitizeTdTable(tableNames.getDeviceTableName(runtime, deviceId, logger)) || defaultSuperTable;
        return `${databaseRef}.${quoteTdIdentifier(base)}`;
    }

    // supertable reference for the device that owns `tagid`
    function superTableRefForTag(tagid) {
        const base = sanitizeTdTable(tableNames.getTagDeviceTableName(runtime, tagid, logger)) || defaultSuperTable;
        return `${databaseRef}.${quoteTdIdentifier(base)}`;
    }

    this.close = function () {
        //do noting
    }

    this.getDaqMap = function (tagid) {
        var dummy = {};
        dummy[tagid] = true;
        return dummy;
    }

    this.init().then(() => logger.info("TDengine connected"))
}

function sanitizeTdTable(name) {
    if (name === undefined || name === null) {
        return '';
    }
    const trimmed = String(name).trim();
    if (trimmed.length === 0) {
        return '';
    }
    return TABLE_IDENTIFIER.test(trimmed) ? trimmed : '';
}

module.exports = {
    create: function (data, logger, currentStorage, runtime) {
        return new TDengine(data, logger, currentStorage, runtime);
    },
    _private: {
        escapeTdString
    }
};
