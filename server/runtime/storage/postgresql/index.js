/**
 * Module to manage the DAQ with PostgreSQL
 * The values are saved in a table (in the configured schema), by default 'data':
 * tagId, tagName, deviceId, deviceName, value (text), dt (timestamp in ms), time (insert time)
 * The table base name can be configured with settings.daqstore.tableName; per-project
 * history isolation keeps the _p_<project> suffix for named projects.
 * A device can override the table for its own values with device.daqSettings.tableName;
 * a device without a table uses the app-level DAQ table (settings.daqstore.tableName, default 'data').
 */

"use strict";

var utils = require('../../utils');
const { Pool } = require('pg');
const pgReaderCheck = require('../../project/storage/postgres');
const projectScope = require('../project-scope');
const tableNames = require('../table-name');
const daqConnection = require('../daq-connection');
const sqlLimits = require('../sql-limits');

const DEFAULT_DATA_TABLE = 'data';
const TABLE_IDENTIFIER = tableNames.TABLE_IDENTIFIER;
const MAX_TABLE_IDENTIFIER_LENGTH = tableNames.MAX_TABLE_IDENTIFIER_LENGTH;

function getDataTableBase(settings, logger) {
    const configured = settings?.daqstore?.tableName;
    if (configured === undefined || configured === null || configured === '') {
        return DEFAULT_DATA_TABLE;
    }
    const name = String(configured).trim();
    if (!name) {
        return DEFAULT_DATA_TABLE;
    }
    if (!TABLE_IDENTIFIER.test(name) || name.length > MAX_TABLE_IDENTIFIER_LENGTH) {
        logger?.warn(`postgresql invalid daqstore.tableName "${name}", fallback to ${DEFAULT_DATA_TABLE}`);
        return DEFAULT_DATA_TABLE;
    }
    return name;
}

function getDataTableIndex(base, scope, dataTable) {
    if (base === DEFAULT_DATA_TABLE) {
        return `data_${scope ? 'p_' + scope + '_' : ''}tagid_dt_idx`;
    }
    let index = `${dataTable}_tagid_dt_idx`;
    if (index.length > MAX_TABLE_IDENTIFIER_LENGTH) {
        index = `${dataTable.slice(0, MAX_TABLE_IDENTIFIER_LENGTH - '_tagid_dt_idx'.length)}_tagid_dt_idx`;
    }
    return index;
}

const DEFAULT_STATEMENT_TIMEOUT = 30000;   // ms, SQL queries (Repeater)

function PostgreSQL(_settings, _log, _currentStorate, _runtime) {
    var settings = _settings; // Application settings
    var logger = _log; // Application logger
    var currentStorage = _currentStorate; // Database to set the last value (current)
    var runtime = _runtime;
    var status = PostgreSQLStatusEnum.CLOSE;

    var client = null;
    var readerPool = null;                  // settings.daqstore.reader login for the SQL queries
    var readerKey = '';
    var schemaPrefix = '';                  // `"schema".` or ''
    var scope = '';                         // per-project DAQ history scope
    var appBase = DEFAULT_DATA_TABLE;       // app-level DAQ table base name (no scope, no schema)
    var tableName = 'data';                 // default (app-level) DAQ history table (schema + scope)
    var dataTable = 'data';                 // per-project DAQ history table (prefixed)
    var dataIndex = 'data_tagid_dt_idx';    // per-project index name
    var fncGetTagProp = null;
    var ensuringTables = {};                // full table name -> in-flight promise
    var ensuredTables = {};                 // full table name -> true once created

    const isMissingTableError = function (err) {
        return err && err.code === '42P01';
    };

    // per-project DAQ history suffix on a table base name
    const applyScope = function (base) {
        let scoped = scope ? `${base}_p_${scope}` : base;
        if (scoped.length > MAX_TABLE_IDENTIFIER_LENGTH) {
            logger?.warn(`postgresql table "${base}" is too long for project scope "${scope}", fallback to ${DEFAULT_DATA_TABLE}`);
            scoped = scope ? `${DEFAULT_DATA_TABLE}_p_${scope}` : DEFAULT_DATA_TABLE;
        }
        return scoped;
    };

    // full table name (schema + scope) for a device; device table overrides app-level table
    const tableForBase = function (base) {
        return schemaPrefix + applyScope(base);
    };

    // DAQ history table for the device that owns `tagid`
    const tableForTag = function (tagid) {
        const deviceTable = tableNames.getTagDeviceTableName(runtime, tagid, logger);
        return tableForBase(deviceTable || appBase);
    };

    const indexFor = function (base, fullTable) {
        return getDataTableIndex(base, scope, fullTable.slice(schemaPrefix.length));
    };

    const indexForTable = function (fullTable) {
        let index = `${fullTable.slice(schemaPrefix.length)}_tagid_dt_idx`;
        if (index.length > MAX_TABLE_IDENTIFIER_LENGTH) {
            index = `${fullTable.slice(schemaPrefix.length, schemaPrefix.length + MAX_TABLE_IDENTIFIER_LENGTH - '_tagid_dt_idx'.length)}_tagid_dt_idx`;
        }
        return index;
    };

    // with the project's connection the DAQ is in the project schema: never a project table (views, users, ...)
    const projectTableError = function (fullTable) {
        if (daqConnection.usesProjectConnection(settings) && daqConnection.isProjectTable(fullTable.slice(schemaPrefix.length))) {
            return new Error(`the DAQ table '${fullTable.slice(schemaPrefix.length)}' is a project table, choose another table name`);
        }
        return null;
    };

    const ensureTable = async function (fullTableName, indexName) {
        if (!client || status !== PostgreSQLStatusEnum.OPEN) {
            return;
        }
        const table = fullTableName || tableName;
        const refused = projectTableError(table);
        if (refused) {
            throw refused;
        }
        if (ensuredTables[table]) {
            return;
        }
        if (ensuringTables[table]) {
            return ensuringTables[table];
        }
        const index = indexName || indexForTable(table);
        // several FUXA on the same DAQ database: one at a time creates the table (IF NOT EXISTS is not safe in parallel)
        ensuringTables[table] = pgReaderCheck.withInitLock(client, `daq:${table}`, async (conn) => {
            await conn.query(`CREATE TABLE IF NOT EXISTS ${table} (id serial PRIMARY KEY, tagId text, tagName text, deviceId text, deviceName text, value text, dt numeric, time timestamp);`);
            await conn.query(`CREATE INDEX IF NOT EXISTS ${index} ON ${table} (tagId, dt);`);
            ensuredTables[table] = true;
        }).finally(() => {
            delete ensuringTables[table];
        });
        return ensuringTables[table];
    };

    this.init = async function () {
        const projectConnection = daqConnection.usesProjectConnection(settings);
        if (!projectConnection && !settings.daqstore.credentials) {
            logger.error('postgresql-init failed! credentials missing');
            return;
        }
        try {
            const connection = daqConnection.connection(settings);
            const schema = connection.schema || '';
            if (schema && !TABLE_IDENTIFIER.test(schema)) {
                throw new Error(`schema name '${schema}' not valid (letters, digits and _ only)`);
            }
            // per-project DAQ history: a dedicated table per project (default project keeps the base table)
            appBase = getDataTableBase(settings, logger);
            scope = projectScope.projectName(settings);
            schemaPrefix = schema ? `"${schema}".` : '';
            dataTable = applyScope(appBase);
            dataIndex = getDataTableIndex(appBase, scope, dataTable);
            tableName = schemaPrefix + dataTable;
            client = new Pool({
                user: connection.user,
                password: connection.password,
                database: connection.database,
                host: connection.host,
                port: connection.port,
                ssl: connection.ssl,
            });
            client.on('error', (err) => logger.error(`postgresql-pool error: ${err}`));
            if (schema) {
                // as the project storage: the schema is created if missing (one FUXA at a time)
                await pgReaderCheck.withInitLock(client, `daqschema:${schema}`, (conn) => conn.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`));
            }
            status = PostgreSQLStatusEnum.OPEN;
            await ensureTable(tableName, dataIndex);
            logger.info(`postgresql-init successful!${projectConnection ? ' (project storage connection)' : ''}`);
        } catch (error) {
            logger.error(`postgresql-init failed! ${error}`);
        }
    };

    this.close = function () {
        try {
            status = PostgreSQLStatusEnum.CLOSE;
            closeReaderPool();
            client?.end().then(() => {
                logger.info('postgresql-close FINISHED');
            }).catch((e) => {
                logger.error(`postgresql-close failed! ${e}`);
            });
        } catch (error) {
            logger.error(`postgresql-close failed! ${error}`);
        }
    };

    this.setCall = function (_fncGetProp) {
        fncGetTagProp = _fncGetProp;
        return this.addDaqValues;
    };

    this.addDaqValue = function (tagId, tagValue) {
        logger.error('postgresql-addDaqValue Not supported!');
    };

    this.addDaqValues = function (tagsValues, deviceName, deviceId) {
        const rows = [];
        const dataToRestore = [];
        for (var tagid in tagsValues) {
            const tag = tagsValues[tagid];
            if (!tag.daq) {
                continue;
            }
            if (tag.daq.restored) {
                dataToRestore.push({ id: tag.id, deviceId: deviceId, value: tag.value });
            }
            if (!tag.daq.enabled || utils.isNullOrUndefined(tag.value) || Number.isNaN(tag.value)) {
                continue;
            }
            const value = utils.isBoolean(tag.value) ? tag.value * 1 : tag.value;
            rows.push([
                tag.id,
                tag.tagref?.name || utils.getTagName(tag) || null,
                deviceId,
                deviceName,
                typeof value === 'object' ? JSON.stringify(value) : String(value),
                tag.timestamp || new Date().getTime()
            ]);
        }
        if (rows.length && client && status === PostgreSQLStatusEnum.OPEN) {
            // table for this device (per-device `daqSettings.tableName`, else app-level DAQ table)
            const deviceTable = tableNames.getDeviceTableName(runtime, deviceId, logger);
            const base = deviceTable || appBase;
            const table = tableForBase(base);
            const index = indexFor(base, table);
            // one statement with parameters for all the values: ($1,$2,...,$6, CURRENT_TIMESTAMP),(...)
            const params = [];
            const values = rows.map(row => {
                const first = params.length + 1;
                params.push(...row);
                return `($${first}, $${first + 1}, $${first + 2}, $${first + 3}, $${first + 4}, $${first + 5}, CURRENT_TIMESTAMP)`;
            });
            const sql = `INSERT INTO ${table} (tagId, tagName, deviceId, deviceName, value, dt, time) VALUES ${values.join(', ')}`;
            const insert = () => client.query(sql, params);
            // create the table if missing (e.g. per-device DAQ table), then insert
            ensureTable(table, index).then(() => insert()).catch(async (err) => {
                if (isMissingTableError(err)) {
                    try {
                        delete ensuredTables[table]; // table may have been dropped; force re-create
                        await ensureTable(table, index);
                        await insert();
                        return;
                    } catch (retryErr) {
                        err = retryErr;
                    }
                }
                logger.error(`postgresql-addDaqValues failed! ${err}`);
            });
        }
        if (dataToRestore.length && currentStorage) {
            currentStorage.setValues(dataToRestore);
        }
    };

    /**
     * Write a batch of the DAQ write queue (docs/specs/021-horizontal-scaling, design §2.4): one
     * INSERT … SELECT FROM unnest(…) per DAQ table for all the entries. Rejects when the database is not
     * open or the insert fails, so the queue keeps the samples.
     * @param {*} entries [{ tags, deviceName, deviceId, ts }]
     * @returns {Promise<number>} rows written
     */
    this.addDaqBatch = async function (entries) {
        if (!client || status !== PostgreSQLStatusEnum.OPEN) {
            throw new Error('postgresql DAQ not open');
        }
        const byTable = new Map();          // table -> { index, columns: [6 arrays] }
        const dataToRestore = [];
        for (const entry of entries) {
            let target = null;
            for (const tagid in entry.tags) {
                const tag = entry.tags[tagid];
                if (!tag || !tag.daq) {
                    continue;
                }
                if (tag.daq.restored) {
                    dataToRestore.push({ id: tag.id, deviceId: entry.deviceId, value: tag.value });
                }
                if (!tag.daq.enabled || utils.isNullOrUndefined(tag.value) || Number.isNaN(tag.value)) {
                    continue;
                }
                if (!target) {
                    const base = tableNames.getDeviceTableName(runtime, entry.deviceId, logger) || appBase;
                    const table = tableForBase(base);
                    target = byTable.get(table);
                    if (!target) {
                        target = { table: table, index: indexFor(base, table), columns: [[], [], [], [], [], []] };
                        byTable.set(table, target);
                    }
                }
                const value = utils.isBoolean(tag.value) ? tag.value * 1 : tag.value;
                const c = target.columns;
                c[0].push(tag.id);
                c[1].push(tag.tagref?.name || utils.getTagName(tag) || null);
                c[2].push(entry.deviceId);
                c[3].push(entry.deviceName);
                c[4].push(typeof value === 'object' ? JSON.stringify(value) : String(value));
                c[5].push(String(tag.timestamp || entry.ts || new Date().getTime()));
            }
        }
        let written = 0;
        for (const target of byTable.values()) {
            const sql = `INSERT INTO ${target.table} (tagId, tagName, deviceId, deviceName, value, dt, time) ` +
                'SELECT t, n, d, dn, v, dt::numeric, CURRENT_TIMESTAMP FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) AS x(t, n, d, dn, v, dt)';
            const insert = () => client.query(sql, target.columns);
            try {
                await ensureTable(target.table, target.index);
                await insert();
            } catch (err) {
                if (!isMissingTableError(err)) {
                    throw err;
                }
                delete ensuredTables[target.table];
                await ensureTable(target.table, target.index);
                await insert();
            }
            written += target.columns[0].length;
        }
        if (dataToRestore.length && currentStorage) {
            currentStorage.setValues(dataToRestore);
        }
        return written;
    };

    /**
     * Run a SQL query (Repeater DB line) in a read-only transaction, the extended protocol allows a single statement only.
     * With settings.daqstore.reader { user, password } the query runs with that login (own pool), else with the DAQ login.
     * Refused when the login can read the FUXA project tables (credentials, e.g. DAQ and project storage in the same
     * database with the same login) or is superuser; statement_timeout reader.statementTimeout (default 30 s)
     */
    // bSCADA: the parameters of a Repeater line are compiled for PostgreSQL (spec 028)
    this.sqlDialect = 'postgres';

    this.query = async function (sql, options) {
        if (!client || status !== PostgreSQLStatusEnum.OPEN) {
            throw new Error('PostgreSQL is not connected');
        }
        const reader = settings.daqstore.reader;
        const pool = (reader && reader.user) ? getReaderPool(reader) : client;
        const login = (reader && reader.user) ? reader.user : daqConnection.connection(settings).user;
        // bSCADA: a chart load (spec 028) may set a smaller time limit and bound values
        const timeout = sqlLimits.pgStatementTimeout(Number(reader && reader.statementTimeout) || DEFAULT_STATEMENT_TIMEOUT, options);
        const run = async () => {
            const conn = await pool.connect();
            try {
                await conn.query('BEGIN READ ONLY');
                await conn.query(`SET LOCAL statement_timeout = ${Math.floor(timeout)}`);
                if (await pgReaderCheck.isUnsafeReader(conn)) {
                    throw new Error(`the login '${login}' can read the FUXA project tables or is a superuser, SQL queries are refused: ` +
                        'set daqstore.reader to a login with SELECT only on the DAQ tables (see docs/storage-migration.md)');
                }
                const result = await conn.query(sqlLimits.pgQuery(sql, options)).catch(err => {
                    throw sqlLimits.pgError(err, options && options.timeoutMs ? timeout : 0);
                });
                return result.rows;
            } finally {
                await conn.query('ROLLBACK').catch(() => {});
                conn.release();
            }
        };
        try {
            return await run();
        } catch (err) {
            if (isMissingTableError(err)) {
                await ensureTable(tableName, dataIndex);
                return await run();
            }
            throw err;
        }
    };

    const getReaderPool = function (reader) {
        const key = JSON.stringify([reader.user, reader.password || '']);
        if (!readerPool || readerKey !== key) {
            closeReaderPool();
            const connection = daqConnection.connection(settings);
            readerPool = new Pool({
                user: reader.user,
                password: reader.password || '',
                database: connection.database,
                host: connection.host,
                port: connection.port,
                ssl: connection.ssl,
                max: 2,
            });
            readerPool.on('error', (err) => logger.error(`postgresql-reader-pool error: ${err}`));
            readerKey = key;
        }
        return readerPool;
    };

    const closeReaderPool = function () {
        if (readerPool) {
            readerPool.end().catch(() => {});
            readerPool = null;
            readerKey = '';
        }
    };

    this.getDaqMap = function (tagid) {
        var dummy = {};
        dummy[tagid] = true;
        return dummy;
    };

    /**
     * Values of the tag between the timestamps (ms), numeric texts returned as numbers
     */
    this.getDaqValue = function (tagid, fromts, tots) {
        if (!client || status !== PostgreSQLStatusEnum.OPEN) {
            return Promise.reject(new Error('PostgreSQL is not connected'));
        }
        // table for the device that owns this tag (per-device `daqSettings.tableName`, else app-level DAQ table)
        const table = tableForTag(tagid);
        const refused = projectTableError(table);
        if (refused) {
            logger.error(`postgresql-getDaqValue failed! ${refused.message}`);
            return Promise.reject(refused);
        }
        const run = () => client.query(`SELECT value, dt FROM ${table} WHERE tagId = $1 AND dt >= $2 AND dt <= $3 ORDER BY dt ASC`,
            [tagid, fromts, tots]).then(result => result.rows.map(row => {
                const number = Number(row.value);
                return {
                    dt: Number(row.dt),
                    value: (row.value !== null && row.value !== '' && !Number.isNaN(number)) ? number : row.value
                };
            }));
        return run().catch(async (error) => {
            if (isMissingTableError(error)) {
                try {
                    delete ensuredTables[table]; // table may have been dropped; force re-create
                    await ensureTable(table);
                    return await run();
                } catch (retryErr) {
                    error = retryErr;
                }
            }
            logger.error(`postgresql-getDaqValue failed! ${error}`);
            throw error;
        });
    };

    this.init();
}

module.exports = {
    create: function (data, logger, currentStorate, runtime) {
        return new PostgreSQL(data, logger, currentStorate, runtime);
    }
};

var PostgreSQLStatusEnum = {
    OPEN: 'open',
    CLOSE: 'close',
};

