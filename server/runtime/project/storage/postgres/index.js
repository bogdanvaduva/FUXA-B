/**
 *  Project storage backend: PostgreSQL, single store (one schema containing ALL projects).
 *  Each project is a row in the `projects` table; every scoped table has a `project_id`
 *  column referencing projects(id). settings.storage.project selects the active project
 *  by name ('' = default project). Same tables and behavior as the SQLite backend,
 *  contract: ../interface.md
 *  The values are parameterized ($1, $2), the table names come only from the TableType whitelist
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool, Client } = require('pg');
const { TableType, ScopedTables, ClearableTables, AlarmTableType, SchedulerTableType, SCHEDULER_COPIED_MARKER } = require('../tables');
const projectName = require('../project-name');
const visibilityRules = require('../../visibility-rules');
const pluginEntries = require('../plugin-entries');
const sqlLimits = require('../../../storage/sql-limits');

const SCHEMA_FILE = path.join(__dirname, 'schema.sql');
const MIGRATION_FILE = path.join(__dirname, 'migrate-to-single-store.sql');

var settings;       // Application settings
var logger;         // Application logger
var pool;           // Connection pool
var readerPool;     // Connection pool of the Repeater reader login (settings.storage.postgres.reader)
var lockPool;       // Connections that hold the item locks of the saves (withItemLock), apart from pool
var poolOptions;    // connection options of pool
var readerKey;      // Connection of readerPool, to recreate it when the settings change
var projectId = 0;  // active project id (0 = none / not initialized)
var schemaName = '';        // schema of the project tables ('' = search_path default)
var changeCallback = null;  // listen(): called when another FUXA writes the project
var presenceCallback = null;    // listenPresence(): editors of the other FUXA instances (ADR-004)
var listenerReady = false;  // the listener connection runs LISTEN
var listener = null;        // dedicated connection with LISTEN
var listenerTimer = null;   // reconnect timer of the listener

// several FUXA on the same database/schema: each write sends a NOTIFY, the other instances reload the project
const NOTIFY_CHANNEL = 'fuxa_project';
const ITEM_LOCK_POOL_SIZE = 4;              // connections holding the item locks of the saves at the same time
const PRESENCE_CHANNEL = 'fuxa_presence';   // editors of the servers (docs/specs/003-editing-together ADR-004)
const PRESENCE_MAX_PAYLOAD = 7900;          // NOTIFY payload limit is 8000 bytes
const INSTANCE_ID = crypto.randomUUID();
const LISTENER_RETRY_MS = 5000;

// a reader login must not read these tables (in any schema, also the prjstorage_backup_* copies)
const PROJECT_TABLE_NAMES = Object.values(TableType).map(table => table.toLowerCase())
    .concat(Object.values(AlarmTableType));

// alarm state/history DDL (spec 007): same statements as schema.sql, executed on every init
// because existing schemas do not re-run schema.sql
const ALARM_DDL = `
CREATE TABLE IF NOT EXISTS alarmstate (nametype TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), type TEXT, status TEXT, ontime BIGINT, offtime BIGINT, acktime BIGINT, PRIMARY KEY (nametype, project_id));
CREATE TABLE IF NOT EXISTS alarmchronicle (sn BIGSERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), nametype TEXT, type TEXT, status TEXT, text TEXT, grp TEXT, ontime BIGINT, offtime BIGINT, acktime BIGINT, userack TEXT, value TEXT);
CREATE TABLE IF NOT EXISTS alarmmeta (name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS plugins (name TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS storemeta (name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS schedulerstate (id TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), data TEXT, last_run TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY (project_id, id));
CREATE INDEX IF NOT EXISTS idx_alarmstate_project_id ON alarmstate(project_id);
CREATE INDEX IF NOT EXISTS idx_alarmchronicle_project_ontime ON alarmchronicle(project_id, ontime);
CREATE INDEX IF NOT EXISTS idx_alarmchronicle_project_nametype_ontime ON alarmchronicle(project_id, nametype, ontime);
`;
// roles that read or run anything on the server
const UNSAFE_ROLES = ['pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program', 'pg_read_all_data'];
// unsafe if the login (or a role it is member of) is superuser, an unsafe role, or can read a project table
const READER_CHECK_SQL = `SELECT EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE pg_has_role(current_user, r.oid, 'MEMBER')
      AND (r.rolsuper OR r.rolname = ANY($2::text[]) OR EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f') AND lower(c.relname) = ANY($1::text[])
            AND n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND n.nspname NOT LIKE 'pg\\_temp\\_%' AND n.nspname NOT LIKE 'pg\\_toast\\_temp\\_%'
            AND has_any_column_privilege(r.oid, c.oid, 'SELECT')))) AS unsafe`;

/**
 * True if the login of the connection can read the FUXA project tables (credentials) or is superuser / an unsafe role:
 * such a login must not run user SQL (Repeater queries)
 */
async function isUnsafeReader(conn) {
    const check = await conn.query(READER_CHECK_SQL, [PROJECT_TABLE_NAMES, UNSAFE_ROLES]);
    return !!check.rows[0].unsafe;
}

function _ensureValidTable(table) {
    const tables = Object.values(TableType);
    if (!tables.includes(table)) {
        throw new Error(`invalid table '${table}'`);
    }
    return table;
}

/**
 * Connection options from settings.storage.postgres
 * @param {*} _settings
 */
function getConnectionOptions(_settings) {
    const cfg = (_settings && _settings.storage && _settings.storage.postgres) || {};
    // single store: settings.storage.postgres.schema is the schema; settings.storage.project selects the project within it
    const schema = cfg.schema || '';
    if (schema && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
        throw new Error(`settings.storage.postgres.schema '${schema}' not valid (letters, digits and _ only)`);
    }
    const options = {
        host: cfg.host || 'localhost',
        port: Number(cfg.port) || 5432,
        database: cfg.database || 'fuxa',
        user: cfg.user || 'fuxa',
        password: cfg.password || '',
        ssl: cfg.ssl || false,
        max: Number(cfg.maxPoolSize) || 10,
        connectionTimeoutMillis: Number(cfg.connectionTimeout) || 10000,
    };
    if (schema) {
        options.options = `-c search_path=${schema}`;
    }
    return { options: options, schema: schema };
}

/**
 * Description of the connection for the logs (without password)
 */
function _describe(options) {
    return `${options.user}@${options.host}:${options.port}/${options.database}`;
}

/**
 * Upsert of one row: the row gets a new seq (moves to the end of the read order) and
 * the devices legacy columns are reset, as SQLite INSERT OR REPLACE
 */
function _upsertSql(table) {
    var sql = `INSERT INTO ${table} (name, project_id, value) VALUES ($1, $2, $3) ON CONFLICT (name, project_id) DO UPDATE SET value = EXCLUDED.value, seq = EXCLUDED.seq`;
    if (table === TableType.DEVICES) {
        sql += ', connection = NULL, cntid = NULL, cntpwd = NULL';
    }
    return sql;
}

/**
 * Init and bind the database resource
 * Resolve true if the project tables already exist
 * @param {*} _settings
 * @param {*} _log
 */
function init(_settings, _log) {
    settings = _settings;
    logger = _log;

    return _bind();
}

/**
 * Connect (health check) and create the tables if not exist.
 * Backward compatibility: if scoped tables exist without project_id, add the column and
 * backfill all rows to the default project.
 */
async function _bind() {
    var connection;
    try {
        connection = getConnectionOptions(settings);
    } catch (err) {
        logger.error(`prjstorage.bind failed! ${err.message}`);
        throw err;
    }
    const options = connection.options;
    if (pool) {
        close();
    }
    schemaName = connection.schema;
    pool = new Pool(options);
    poolOptions = options;
    pool.on('error', (err) => logger.error(`prjstorage.postgres pool error: ${err}`));
    try {
        await pool.query('SELECT 1');
    } catch (err) {
        const message = `prjstorage.bind failed! cannot connect to PostgreSQL ${_describe(options)}, check settings.storage.postgres: ${err.message}`;
        logger.error(message);
        close();
        throw new Error(message);
    }
    try {
        // several FUXA starting together on the same schema: one at a time creates / migrates it
        const exist = await withInitLock(pool, `schema:${connection.schema}`, async (client) => {
            if (connection.schema) {
                await client.query(`CREATE SCHEMA IF NOT EXISTS ${connection.schema}`);
            }
            // Startup schema check: old format = project tables exist but no `projects` table.
            const hasProjects = (await client.query(`SELECT to_regclass('projects') IS NOT NULL AS exist`)).rows[0].exist;
            const hasGeneral = (await client.query(`SELECT to_regclass('${TableType.GENERAL}') IS NOT NULL AS exist`)).rows[0].exist;
            var _exist;
            if (!hasProjects && hasGeneral) {
                // old database: apply the SQL migration in one transaction
                await _runMigrationSql(client);
                _exist = true;
            } else if (!hasProjects && !hasGeneral) {
                // brand-new installation: create the single-store schema
                await client.query(fs.readFileSync(SCHEMA_FILE, 'utf8'));
                _exist = false;
            } else {
                // already migrated: nothing to do
                _exist = hasGeneral;
            }
            // per-user project permissions column (additive, idempotent)
            await client.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS permission JSON`);
            // alarm state/history tables (spec 007, additive, idempotent): existing schemas
            // never re-run schema.sql, so create them here on every init
            await client.query(ALARM_DDL);
            await _ensureDefaultProject(client);
            return _exist;
        });
        projectId = await _resolveProjectId(settings);
        logger.info(`prjstorage.connected-to ${_describe(options)}${connection.schema ? ' schema ' + connection.schema : ''} database`, true);
        if (changeCallback || presenceCallback) {
            _startListener();
        }
        return exist;
    } catch (err) {
        const message = `prjstorage.bind failed! ${err.message}`;
        logger.error(message);
        close();
        throw new Error(message);
    }
}

/**
 * Apply the single-store migration SQL file in one transaction on the given connection.
 */
async function _runMigrationSql(client) {
    logger.info('prjstorage: old PostgreSQL schema detected, applying single-store migration', true);
    const sql = fs.readFileSync(MIGRATION_FILE, 'utf8');
    try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    }
    logger.info('prjstorage: PostgreSQL schema migrated to single-store', true);
}

/**
 * Ensure the default project row exists.
 */
async function _ensureDefaultProject(executor) {
    await (executor || pool).query(
        `INSERT INTO projects (name, title) VALUES ($1, $1) ON CONFLICT (name) DO NOTHING`,
        [projectName.DEFAULT_PROJECT]
    );
}

/**
 * Resolve the active project id from settings.storage.project (creating it if missing).
 */
async function _resolveProjectId(_settings) {
    const name = projectName.getProjectName(_settings) || projectName.DEFAULT_PROJECT;
    var row = await pool.query('SELECT id FROM projects WHERE name = $1', [name]);
    if (!row.rows.length) {
        // another FUXA may create the same project at the same time
        await pool.query('INSERT INTO projects (name, title) VALUES ($1, $1) ON CONFLICT (name) DO NOTHING', [name]);
        row = await pool.query('SELECT id FROM projects WHERE name = $1', [name]);
    }
    return row.rows[0].id;
}

/**
 * Run fn holding a PostgreSQL advisory lock (database wide) named by key: the DDL of the FUXA instances
 * starting together on the same database (CREATE SCHEMA / TABLE IF NOT EXISTS) is not safe in parallel,
 * it fails with 'duplicate key value violates unique constraint "pg_namespace_nspname_index"' / "pg_class_..."
 * fn runs its queries on the connection that holds the lock (no other connection of the pool needed)
 * @param {*} pool pool of the database
 * @param {string} key lock name, the same for the instances that must not run in parallel
 * @param {*} fn async function(client) to run with the lock
 */
async function withInitLock(pool, key, fn) {
    const client = await pool.connect();
    const lockKey = `fuxa_init:${key}`;
    try {
        await client.query('SELECT pg_advisory_lock(hashtext($1))', [lockKey]);
        try {
            return await fn(client);
        } finally {
            await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => {});
        }
    } finally {
        client.release();
    }
}

/**
 * Run fn holding the item lock of a project item (docs/specs/003-editing-together, ADR-005): the check of the
 * revision and the write of one item, one save after the other on every server of the store.
 * The lock is a session advisory lock held on a connection of its own pool, so fn runs its queries on the
 * main pool and a save never waits for a connection the saves holding the locks have taken; the other
 * servers read the row after it is committed. A server that dies releases its locks with its connection.
 * @param {*} pid project id, undefined for the active project
 * @param {string} key '<table>:<name>' of the item
 * @param {*} fn async function() that checks and writes the item
 */
async function withItemLock(pid, key, fn) {
    if (!pool || !poolOptions) {
        return fn();
    }
    if (!lockPool) {
        lockPool = new Pool(Object.assign({}, poolOptions, { max: ITEM_LOCK_POOL_SIZE }));
        lockPool.on('error', (err) => logger.error(`prjstorage.postgres lock pool error: ${err}`));
    }
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    const lockKey = `fuxa_item:${schemaName}:${targetPid}:${key}`;
    const client = await lockPool.connect();
    let release = true;
    try {
        await client.query('SELECT pg_advisory_lock(hashtext($1))', [lockKey]);
        try {
            return await fn();
        } finally {
            await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(err => {
                // a connection that cannot unlock is closed: the lock goes with it
                release = err;
            });
        }
    } finally {
        client.release(release === true ? undefined : release);
    }
}

/**
 * Set default project value in database (for the active project)
 */
function setDefault(pid) {
    return new Promise(function (resolve, reject) {
        var scs = [];
        scs.push({ table: TableType.GENERAL, name: 'version', value: '1.00' });
        scs.push({ table: TableType.DEVICES, name: 'server', value: { 'id': '0', 'name': 'FUXA Server', 'type': 'FuxaServer', 'property': {} } });
        setSections(scs, pid).then(() => {
            resolve();
        }).catch(function (err) {
            reject(err);
        });
    });
}

/**
 * Access permission of a project: { groups: number, roles: string[] } or null (everyone).
 */
async function getProjectPermission(name) {
    const result = await pool.query('SELECT permission FROM projects WHERE name = $1', [name || projectName.DEFAULT_PROJECT]);
    if (!result.rows.length || result.rows[0].permission === null) {
        return null;
    }
    return result.rows[0].permission;
}

async function setProjectPermission(name, permission) {
    const value = permission ? JSON.stringify(permission) : null;
    await pool.query('UPDATE projects SET permission = $1 WHERE name = $2', [value, name || projectName.DEFAULT_PROJECT]);
}

/**
 * Numeric id of a project by name ('' / 'default' -> default project). Resolves null if unknown.
 */
async function getProjectId(name) {
    const result = await pool.query('SELECT id FROM projects WHERE name = $1', [name || projectName.DEFAULT_PROJECT]);
    return result.rows.length ? result.rows[0].id : null;
}

/**
 * Clear all scoped rows of one project (except devicesSecurity), used by setProject(pid).
 */
async function clearProject(pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const table of ClearableTables) {
            await client.query(`DELETE FROM ${table} WHERE project_id = $1`, [targetPid]);
        }
        // the other instances must also drop the rows of the tables the next write leaves empty
        await _notify(client, ClearableTables, [targetPid]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Insert the list of values in database tables, if exist replace the value of name(key)
 * All in one transaction, for the active project
 * @param {*} sections
 */
function setSections(sections, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return new Promise(async function (resolve, reject) {
        var client;
        try {
            client = await pool.connect();
        } catch (err) {
            logger.error(`prjstorage.set failed! ${err}`);
            return reject();
        }
        try {
            await client.query('BEGIN');
            for (var i = 0; i < sections.length; i++) {
                var table = _ensureValidTable(sections[i].table);
                var value = JSON.stringify(sections[i].value);
                await client.query(_upsertSql(table), [sections[i].name, targetPid, value]);
            }
            await _notify(client, sections.map(section => section.table), [targetPid]);
            await client.query('COMMIT');
            resolve();
        } catch (err) {
            try {
                await client.query('ROLLBACK');
            } catch (_) {}
            logger.error(`prjstorage.set failed! ${err}`);
            reject();
        } finally {
            client.release();
        }
    });
}

/**
 * Insert the values in database table, if exist replace the value of name(key)
 * for the active project
 * @param {*} section
 */
function setSection(section, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return new Promise(function (resolve, reject) {
        try {
            var table = _ensureValidTable(section.table);
            var value = JSON.stringify(section.value);
            pool.query(_upsertSql(table), [section.name, targetPid, value]).then(function () {
                _notify(pool, [table], [targetPid]);
                resolve();
            }).catch(function (err) {
                logger.error(`prjstorage.set failed! ${err}`);
                reject();
            });
        } catch (err) {
            logger.error(`prjstorage.set failed! ${err}`);
            reject();
        }
    });
}

/**
 * Return all values of table with this name, the value as stored JSON text
 * If name is null return all values in table, in the order of the last write, for the active project
 * @param {*} table
 * @param {*} name
 */
function getSection(table, name, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return new Promise(function (resolve, reject) {
        try {
            var safeTable = _ensureValidTable(table);
            var sql = `SELECT name, value::text AS value FROM ${safeTable} WHERE project_id = $1`;
            var params = [targetPid];
            if (name) {
                sql += ' AND name = $2';
                params.push(name);
            }
            sql += ' ORDER BY seq';
            pool.query(sql, params).then(result => resolve(result.rows)).catch(reject);
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Delete the values in database table for the active project
 * @param {*} section
 */
function deleteSection(section, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return new Promise(function (resolve, reject) {
        try {
            var table = _ensureValidTable(section.table);
            pool.query(`DELETE FROM ${table} WHERE name = $1 AND project_id = $2`, [section.name, targetPid]).then(function () {
                _notify(pool, [table], [targetPid]);
                resolve();
            }).catch(reject);
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Close the database
 */
function close() {
    _stopListener();
    _closeReader();
    if (lockPool) {
        const _lockPool = lockPool;
        lockPool = null;
        _lockPool.end().catch(() => {});
    }
    if (pool) {
        const _pool = pool;
        pool = null;
        _pool.end().catch(err => logger && logger.error(`prjstorage.close failed! ${err}`));
    }
    projectId = 0;
}

/**
 * Export all the tables: { table: [{ name, project_id, value }] } with the stored JSON text,
 * in read order, for all projects.
 */
async function exportTables() {
    const data = {};
    for (const table of Object.values(TableType)) {
        data[table] = (await pool.query(`SELECT name, project_id, value::text AS value FROM ${table} ORDER BY project_id, seq`)).rows;
    }
    return data;
}

/**
 * Replace all the tables (including devicesSecurity) with the exported data, in one transaction.
 * The exported rows include project_id, so data for all projects is replaced.
 * If the tables are not empty and options.backup, first copies them to the schema prjstorage_backup_<time>
 * Resolve { backup: schema | null, rows: count }
 * @param {*} data exportTables() of a backend
 * @param {*} options { backup: true }
 */
async function importTables(data, options = {}) {
    const client = await pool.connect();
    let backup = null;
    let rows = 0;
    try {
        await client.query('BEGIN');
        let existing = 0;
        for (const table of Object.values(TableType)) {
            existing += (await client.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count;
        }
        if (existing && options.backup) {
            backup = `prjstorage_backup_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
            await client.query(`CREATE SCHEMA ${backup}`);
            for (const table of Object.values(TableType)) {
                await client.query(`CREATE TABLE ${backup}.${table} AS SELECT * FROM ${table}`);
            }
            await client.query(`CREATE TABLE ${backup}.projects AS SELECT * FROM projects`);
            for (const table of Object.values(AlarmTableType).concat(Object.values(SchedulerTableType))) {
                if (await _alarmTableExists(client, table)) {
                    await client.query(`CREATE TABLE ${backup}.${table} AS SELECT * FROM ${table}`);
                }
            }
        }
        for (const table of Object.values(TableType)) {
            await client.query(`DELETE FROM ${table}`);
            for (const row of (data[table] || [])) {
                await client.query(`INSERT INTO ${table} (name, project_id, value) VALUES ($1, $2, $3)`, [row.name, row.project_id, row.value]);
                rows++;
            }
        }
        await _notify(client, Object.values(TableType));
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    return { backup: backup, rows: rows };
}

/**
 * Export the active project's tables: { table: [{ name, value }] } in read order.
 * Used to copy a project to another project within the same store.
 */
async function exportProject() {
    const data = {};
    for (const table of Object.values(TableType)) {
        data[table] = (await pool.query(`SELECT name, value::text AS value FROM ${table} WHERE project_id = $1 ORDER BY seq`, [projectId])).rows;
    }
    return data;
}

/**
 * Import data into the active project, replacing all its rows.
 * Used to copy a project from another project within the same store.
 * @param {*} data exportProject() result
 */
async function importProject(data) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const table of Object.values(TableType)) {
            await client.query(`DELETE FROM ${table} WHERE project_id = $1`, [projectId]);
            for (const row of (data[table] || [])) {
                await client.query(`INSERT INTO ${table} (name, project_id, value) VALUES ($1, $2, $3)`, [row.name, projectId, row.value]);
            }
        }
        await _notify(client, Object.values(TableType), [projectId]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Description of the store, without password (for the logs and the storage marker)
 */
function describe(_settings) {
    const connection = getConnectionOptions(_settings || settings);
    return {
        type: 'postgres', host: connection.options.host, port: connection.options.port,
        database: connection.options.database, user: connection.options.user, schema: connection.schema || '',
        project: projectName.getProjectName(_settings || settings) || projectName.DEFAULT_PROJECT
    };
}

/**
 * Projects of this storage: [{ name, store }], read from the projects table.
 * With the backend not connected to this database, a connection of its own
 * @param {*} _settings application settings (storage.postgres)
 */
async function _readPostgresProjectTitle(executor, schema, pid) {
    try {
        const result = await executor.query(`SELECT value FROM "${schema}".general WHERE name = $1 AND project_id = $2`, ['projectName', pid]);
        const row = result.rows[0];
        if (!row) return null;
        const val = JSON.parse(row.value);
        return typeof val === 'string' && val ? val : null;
    } catch (_) { return null; }
}

async function listProjects(_settings) {
    const cfg = (_settings && _settings.storage && _settings.storage.postgres) || {};
    const defaultSettings = Object.assign({}, _settings, { storage: Object.assign({}, _settings.storage, { project: '' }) });
    const connection = getConnectionOptions(defaultSettings);
    const current = pool ? getConnectionOptions(settings).options : null;
    const own = !current || current.host !== connection.options.host || current.port !== connection.options.port
        || current.database !== connection.options.database;
    const queryPool = own ? new Pool(Object.assign({}, connection.options, { max: 1 })) : pool;
    if (own) {
        queryPool.on('error', () => {});
    }
    const where = `${connection.options.user}@${connection.options.host}:${connection.options.port}/${connection.options.database}`;
    try {
        const result = await queryPool.query(`SELECT id, name, title FROM projects ORDER BY name = '${projectName.DEFAULT_PROJECT}' DESC, name`);
        const activeName = projectName.getProjectName(_settings) || projectName.DEFAULT_PROJECT;
        const projects = result.rows.map(row => ({
            name: row.name === projectName.DEFAULT_PROJECT ? '' : row.name,
            title: row.title || row.name,
            store: `${where}${connection.schema ? ' schema ' + connection.schema : ''}`,
            active: row.name === activeName
        }));
        // Try to read the display title from general.projectName for each project
        const defaultSchema = connection.schema || '';
        for (const prj of projects) {
            try {
                const pidRow = await queryPool.query(`SELECT id FROM projects WHERE name = $1`, [prj.name === '' ? projectName.DEFAULT_PROJECT : prj.name]);
                if (pidRow.rows.length) {
                    const pid = pidRow.rows[0].id;
                    const title = await _readPostgresProjectTitle(queryPool, defaultSchema, pid);
                    if (title) prj.title = title;
                }
            } catch (_) { /* fall back to name */ }
        }
        return projects;
    } finally {
        if (own) {
            await queryPool.end().catch(() => {});
        }
    }
}

/**
 * Check a connection (settings.storage.postgres) without changing the backend: SELECT 1
 */
async function testConnection(_settings) {
    const connection = getConnectionOptions(_settings);
    const testPool = new Pool(Object.assign({}, connection.options, { max: 1 }));
    testPool.on('error', () => {});
    try {
        await testPool.query('SELECT 1');
        // a FUXA project already in the database/schema (to use it instead of copying the current one)
        const exist = await testPool.query(`SELECT to_regclass('${TableType.GENERAL}') IS NOT NULL AND to_regclass('${TableType.VIEWS}') IS NOT NULL
            AND to_regclass('${TableType.DEVICES}') IS NOT NULL AS exist`);
        if (!exist.rows[0].exist) {
            return { project: null };
        }
        // single store: the rows of the project of _settings (settings.storage.project); an old database (no projects table): all
        const single = (await testPool.query(`SELECT to_regclass('projects') IS NOT NULL AS exist`)).rows[0].exist;
        const name = projectName.getProjectName(_settings) || projectName.DEFAULT_PROJECT;
        const where = single ? 'WHERE project_id = (SELECT id FROM projects WHERE name = $1)' : '';
        const counts = await testPool.query(`SELECT (SELECT count(*)::int FROM ${TableType.VIEWS} ${where}) AS views,
            (SELECT count(*)::int FROM ${TableType.DEVICES} ${where}) AS devices, (SELECT count(*)::int FROM ${TableType.GENERAL} ${where}) AS general`,
            single ? [name] : []);
        const row = counts.rows[0];
        return { project: (row.views || row.devices || row.general) ? { views: row.views, devices: row.devices } : null };
    } finally {
        await testPool.end().catch(() => {});
    }
}

/**
 * Run a read-only query (Repeater 'FUXA Project DB (PostgreSQL)') with the reader login of
 * settings.storage.postgres.reader { user, password, statementTimeout }: its own connection (the query
 * cannot take the privileges of the FUXA login), one statement, READ ONLY transaction, rolled back.
 * Refused when the login can read the project tables (credentials) or is superuser.
 * With tables { <table>: [{ <column>: <value> }] } (the sanitized project) they are created as temporary tables
 * of the transaction, dropped at the end, before the query: column names in lower case (unquoted SQL names
 * match them), types from the values (boolean, double precision, text, else jsonb), id/name text, value jsonb
 */
async function queryAsReader(sql, tables, queryOptions) {
    const reader = settings && settings.storage && settings.storage.postgres && settings.storage.postgres.reader;
    if (!reader || !reader.user) {
        throw new Error('settings.storage.postgres.reader not defined');
    }
    const connection = getConnectionOptions(settings);
    const options = Object.assign({}, connection.options, { user: reader.user, password: reader.password || '', max: 2 });
    const key = JSON.stringify([options.host, options.port, options.database, options.user, options.password, options.options || '']);
    if (!readerPool || readerKey !== key) {
        _closeReader();
        readerPool = new Pool(options);
        readerPool.on('error', (err) => logger && logger.error(`prjstorage.postgres reader pool error: ${err}`));
        readerKey = key;
    }
    // bSCADA: a chart load (spec 028) may set a smaller time limit and bound values
    const timeout = sqlLimits.pgStatementTimeout(Number(reader.statementTimeout) || 30000, queryOptions);
    const client = await readerPool.connect();
    try {
        // read-write only for the temporary tables, then read only before the query
        await client.query(tables ? 'BEGIN' : 'BEGIN READ ONLY');
        await client.query(`SET LOCAL statement_timeout = ${Math.floor(timeout)}`);
        if (await isUnsafeReader(client)) {
            throw new Error(`the reader login '${reader.user}' can read the FUXA project tables or is a superuser, ` +
                'use a login with SELECT only on your own tables (see docs/storage-migration.md)');
        }
        if (tables) {
            for (const table of Object.keys(tables)) {
                await _createTempTable(client, table, tables[table] || []);
            }
            await client.query('SET TRANSACTION READ ONLY');
        }
        // extended protocol: a single statement (no 'COMMIT; ...')
        const result = await client.query(sqlLimits.pgQuery(sql, queryOptions)).catch(err => {
            throw sqlLimits.pgError(err, queryOptions && queryOptions.timeoutMs ? timeout : 0);
        });
        return result.rows;
    } finally {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
    }
}

function _pgType(values) {
    const set = values.filter(v => v !== null && v !== undefined);
    if (set.length && set.every(v => typeof v === 'boolean')) {
        return 'boolean';
    }
    if (set.length && set.every(v => typeof v === 'number' && isFinite(v))) {
        return 'double precision';
    }
    if (set.every(v => typeof v === 'string')) {
        return 'text';
    }
    return 'jsonb';
}

/**
 * Temporary table (dropped at the end of the transaction) with the rows, filled with one jsonb parameter
 */
async function _createTempTable(client, table, rows) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
        return;
    }
    const columns = new Map();      // lower case name -> row key
    ['id', 'name', 'value'].forEach(key => columns.set(key, key));
    rows.forEach(row => Object.keys(row || {}).forEach(key => {
        const lower = key.toLowerCase();
        if (/^[a-z_][a-z0-9_]*$/.test(lower) && !columns.has(lower)) {
            columns.set(lower, key);
        }
    }));
    const defs = [];
    columns.forEach((key, column) => {
        const type = (column === 'id' || column === 'name') ? 'text' : (column === 'value') ? 'jsonb' : _pgType(rows.map(row => row[key]));
        defs.push(`"${column}" ${type}`);
    });
    const name = table.toLowerCase();
    await client.query(`CREATE TEMP TABLE "${name}" (${defs.join(', ')}) ON COMMIT DROP`);
    if (!rows.length) {
        return;
    }
    const records = rows.map(row => {
        const record = {};
        columns.forEach((key, column) => record[column] = (row[key] === undefined) ? null : row[key]);
        return record;
    });
    await client.query(`INSERT INTO "${name}" SELECT * FROM jsonb_populate_recordset(NULL::"${name}", $1::jsonb)`, [JSON.stringify(records)]);
}

function _closeReader() {
    if (readerPool) {
        const _pool = readerPool;
        readerPool = null;
        readerKey = null;
        _pool.end().catch(() => {});
    }
}

/**
 * NOTIFY the other FUXA instances that the project tables changed (sent at COMMIT when in a transaction)
 * A failed NOTIFY does not fail the write: the other instances see the change at their next reload
 * @param {*} executor pool or client in transaction
 * @param {*} tables changed tables
 * @param {*} projects ids of the changed projects; omitted when the change is not scoped to some projects
 *  (e.g. importTables), then every instance on the schema applies it
 */
function _notify(executor, tables, projects) {
    const change = { origin: INSTANCE_ID, schema: schemaName, tables: Array.from(new Set(tables)) };
    if (Array.isArray(projects)) {
        change.projects = Array.from(new Set(projects.map(Number)));
    }
    const payload = JSON.stringify(change);
    return Promise.resolve().then(() => executor.query('SELECT pg_notify($1, $2)', [NOTIFY_CHANNEL, payload])).catch(err => {
        logger && logger.warn(`prjstorage.postgres notify failed: ${err.message || err}`);
    });
}

/**
 * NOTIFY the other FUXA instances of the schema that the security settings of its users changed
 * (docs/specs/006-security-in-project-store); older instances get tables [] and ignore it
 * @param {*} executor pool of the users store
 * @param {*} schema schema of the users store
 */
function notifySecurity(executor, schema) {
    const payload = JSON.stringify({ origin: INSTANCE_ID, schema: schema || '', tables: [], security: true });
    return Promise.resolve().then(() => executor.query('SELECT pg_notify($1, $2)', [NOTIFY_CHANNEL, payload])).catch(err => {
        logger && logger.warn(`prjstorage.postgres notify security failed: ${err.message || err}`);
    });
}

/**
 * NOTIFY the other FUXA instances of the schema that the plugin list of the store changed (spec 019):
 * they install the recorded plugins they are missing; older instances get tables [] and ignore it
 */
function _notifyPlugins() {
    const payload = JSON.stringify({ origin: INSTANCE_ID, schema: schemaName, tables: [], plugins: true });
    return Promise.resolve().then(() => pool.query('SELECT pg_notify($1, $2)', [NOTIFY_CHANNEL, payload])).catch(err => {
        logger && logger.warn(`prjstorage.postgres notify plugins failed: ${err.message || err}`);
    });
}

/**
 * Send a presence message to the other FUXA instances of the schema (channel fuxa_presence, ADR-004);
 * resolves false without a store or when the message is too large
 * @param {*} message { type, project?, editors? }
 */
function notifyPresence(message) {
    if (!pool) {
        return Promise.resolve(false);
    }
    const payload = JSON.stringify(Object.assign({}, message, { origin: INSTANCE_ID, schema: schemaName }));
    if (Buffer.byteLength(payload, 'utf8') > PRESENCE_MAX_PAYLOAD) {
        logger && logger.warn('prjstorage.postgres presence message too large, not sent');
        return Promise.resolve(false);
    }
    return Promise.resolve().then(() => pool.query('SELECT pg_notify($1, $2)', [PRESENCE_CHANNEL, payload])).then(() => true).catch(err => {
        logger && logger.warn(`prjstorage.postgres notify presence failed: ${err.message || err}`);
        return false;
    });
}

/**
 * True if a change notification concerns the project with id pid: the change lists that project,
 * or it lists no projects (not project-scoped, or sent by a version without project ids)
 * @param {*} change parsed NOTIFY payload
 * @param {*} pid id of the project in use
 */
function isChangeForProject(change, pid) {
    if (!change || !Array.isArray(change.projects)) {
        return true;
    }
    return change.projects.map(Number).includes(Number(pid));
}

/**
 * Call callback({ tables, reconnected, otherProjects? }) when another FUXA instance changes the project in the
 * same database and schema (PostgreSQL LISTEN), null to stop
 * reconnected: the listener connection was lost, changes in the meantime are unknown (tables: all)
 * otherProjects: ids of the changed projects when none is the project in use
 * scoped: the change lists its projects (and the project in use is one of them)
 * @param {*} callback
 */
function listen(callback) {
    changeCallback = callback || null;
    _updateListener();
}

/**
 * Call callback(message, origin) for the presence messages of the other FUXA instances of the schema
 * (channel fuxa_presence, docs/specs/003-editing-together ADR-004), and callback({ type: 'ready' }) when the
 * listener runs LISTEN (after every (re)connection), null to stop
 * @param {*} callback
 */
function listenPresence(callback) {
    presenceCallback = callback || null;
    _updateListener();
    if (presenceCallback && listener && listenerReady) {
        const current = presenceCallback;
        setImmediate(() => current === presenceCallback && presenceCallback({ type: 'ready' }));
    }
}

function _updateListener() {
    if (!changeCallback && !presenceCallback) {
        _stopListener();
    } else if (pool && !listener) {
        _startListener();
    }
}

function _startListener(reconnected) {
    if (listener || (!changeCallback && !presenceCallback) || !pool) {
        return;
    }
    let options;
    try {
        options = getConnectionOptions(settings).options;
    } catch (err) {
        return;
    }
    const client = new Client(options);
    listener = client;
    const retry = (err) => {
        if (listener !== client) {
            return;
        }
        listener = null;
        listenerReady = false;
        client.end().catch(() => {});
        logger && logger.warn(`prjstorage.postgres change listener lost, retry in ${LISTENER_RETRY_MS / 1000}s: ${err && err.message ? err.message : err}`);
        clearTimeout(listenerTimer);
        listenerTimer = setTimeout(() => _startListener(true), LISTENER_RETRY_MS);
    };
    client.on('error', retry);
    client.on('end', () => retry('connection closed'));
    client.on('notification', (message) => {
        if (message.channel === PRESENCE_CHANNEL && presenceCallback) {
            _onPresence(message.payload);
            return;
        }
        if (message.channel !== NOTIFY_CHANNEL || !changeCallback) {
            return;
        }
        let change;
        try {
            change = JSON.parse(message.payload);
        } catch (err) {
            return;
        }
        if (!change || change.origin === INSTANCE_ID || (change.schema || '') !== schemaName) {
            return;
        }
        if (change.plugins === true) {
            // plugin list of the store (spec 019), not the project
            changeCallback({ plugins: true, tables: [], reconnected: false });
            return;
        }
        if (change.security === true) {
            // security settings of the users of the schema, not the project
            changeCallback({ security: true, tables: [], reconnected: false });
            return;
        }
        const tables = Array.isArray(change.tables) ? change.tables : Object.values(TableType);
        // single store: a change of another project does not concern the project this instance runs
        // (notifications without 'projects', from older versions or not project-scoped, apply to all),
        // but the project runtimes and the gateways of that project (otherProjects, docs/specs/002-project-runtimes)
        if (!isChangeForProject(change, projectId)) {
            changeCallback({ tables: tables, reconnected: false, otherProjects: change.projects.map(Number) });
            return;
        }
        changeCallback({ tables: tables, reconnected: false, scoped: Array.isArray(change.projects) });
    });
    client.connect().then(() => client.query(`LISTEN ${NOTIFY_CHANNEL}`)).then(() => client.query(`LISTEN ${PRESENCE_CHANNEL}`)).then(() => {
        if (listener !== client) {
            return;
        }
        listenerReady = true;
        logger && logger.info('prjstorage.postgres listening for project changes of other FUXA instances', true);
        if (reconnected && changeCallback) {
            changeCallback({ tables: Object.values(TableType), reconnected: true });
        }
        if (presenceCallback) {
            presenceCallback({ type: 'ready' });
        }
    }).catch(retry);
}

function _onPresence(payload) {
    let message;
    try {
        message = JSON.parse(payload);
    } catch (err) {
        return;
    }
    if (!message || typeof message !== 'object' || message.origin === INSTANCE_ID || (message.schema || '') !== schemaName) {
        return;
    }
    const origin = message.origin;
    delete message.origin;
    delete message.schema;
    presenceCallback(message, origin);
}

function _stopListener() {
    clearTimeout(listenerTimer);
    listenerTimer = null;
    listenerReady = false;
    if (listener) {
        const client = listener;
        listener = null;
        client.end().catch(() => {});
    }
}

/**
 * Rename a project (and optionally change its title). The default project cannot be renamed.
 * Resolve { ok: true }. Reject if the new name is invalid/reserved or already used.
 */
async function renameProject(oldName, newName, title) {
    if (oldName === projectName.DEFAULT_PROJECT) {
        throw new Error('the default project cannot be renamed');
    }
    if (!projectName.isValidProjectName(newName) || newName === projectName.DEFAULT_PROJECT) {
        throw new Error(`project name not valid: letters, digits and _ only, max 40, not '${projectName.DEFAULT_PROJECT}'`);
    }
    if (newName === oldName) {
        return { ok: true };
    }
    const exists = await pool.query('SELECT id FROM projects WHERE name = $1', [newName]);
    if (exists.rows.length) {
        throw new Error(`the project '${newName}' already exists`);
    }
    const row = await pool.query('SELECT id FROM projects WHERE name = $1', [oldName]);
    if (!row.rows.length) {
        throw new Error(`the project '${oldName}' does not exist`);
    }
    await pool.query('UPDATE projects SET name = $1, title = $2 WHERE id = $3', [newName, title || newName, row.rows[0].id]);
    await _notify(pool, Object.values(TableType), [row.rows[0].id]);
    return { ok: true };
}

/**
 * Delete a project and all its scoped rows. The default project cannot be deleted.
 * With options.backup, first saves the whole store in a backup schema (recoverable).
 * Resolve { backup, rows }.
 */
async function deleteProject(name, options = {}) {
    if (name === projectName.DEFAULT_PROJECT) {
        throw new Error('the default project cannot be deleted');
    }
    const row = await pool.query('SELECT id FROM projects WHERE name = $1', [name]);
    if (!row.rows.length) {
        throw new Error(`the project '${name}' does not exist`);
    }
    const pid = row.rows[0].id;
    const client = await pool.connect();
    let backup = null;
    let removed = 0;
    try {
        await client.query('BEGIN');
        if (options.backup) {
            backup = `prjstorage_backup_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
            await client.query(`CREATE SCHEMA ${backup}`);
            await client.query(`CREATE TABLE ${backup}.projects AS SELECT * FROM projects`);
            for (const table of Object.values(TableType)) {
                await client.query(`CREATE TABLE ${backup}.${table} AS SELECT * FROM ${table}`);
            }
            for (const table of Object.values(AlarmTableType).concat(Object.values(SchedulerTableType))) {
                if (await _alarmTableExists(client, table)) {
                    await client.query(`CREATE TABLE ${backup}.${table} AS SELECT * FROM ${table}`);
                }
            }
        }
        for (const table of Object.values(TableType)) {
            const count = await client.query(`SELECT count(*)::int AS count FROM ${table} WHERE project_id = $1`, [pid]);
            removed += count.rows[0].count;
            await client.query(`DELETE FROM ${table} WHERE project_id = $1`, [pid]);
        }
        // alarm state/history of the project (not counted in rows: those are key/value only)
        for (const table of [AlarmTableType.STATE, AlarmTableType.CHRONICLE, SchedulerTableType.STATE]) {
            if (await _alarmTableExists(client, table)) {
                await client.query(`DELETE FROM ${table} WHERE project_id = $1`, [pid]);
            }
        }
        await client.query('DELETE FROM projects WHERE id = $1', [pid]);
        await _notify(client, Object.values(TableType), [pid]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    return { backup: backup, rows: removed };
}

/**
 * Alarm state / history (spec 007). Operational rows scoped by project_id in the dedicated
 * alarmstate/alarmchronicle tables; alarmmeta holds the store-wide legacy-copy marker.
 * No method here sends the fuxa_project NOTIFY (operational rows, processing server only).
 * BIGINT epoch-ms / BIGSERIAL values come back from pg as strings: they are converted to
 * numbers so both backends return the same row shapes.
 */
function _alarmPid(pid) {
    return (pid === undefined || pid === null) ? projectId : pid;
}

function _alarmVal(value) {
    return value === undefined ? null : value;
}

function _alarmNum(value) {
    return (value === null || value === undefined) ? null : Number(value);
}

function _mapAlarmStateRow(row) {
    const mapped = {
        nametype: row.nametype, type: row.type, status: row.status,
        ontime: _alarmNum(row.ontime), offtime: _alarmNum(row.offtime), acktime: _alarmNum(row.acktime)
    };
    if (row.project_id !== undefined) {
        mapped.project_id = _alarmNum(row.project_id);
    }
    return mapped;
}

function _mapAlarmChronicleRow(row) {
    const mapped = {
        sn: _alarmNum(row.sn), nametype: row.nametype, type: row.type, status: row.status, text: row.text, grp: row.grp,
        ontime: _alarmNum(row.ontime), offtime: _alarmNum(row.offtime), acktime: _alarmNum(row.acktime),
        userack: row.userack, value: row.value
    };
    if (row.project_id !== undefined) {
        mapped.project_id = _alarmNum(row.project_id);
    }
    return mapped;
}

async function _alarmTx(work) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

async function _fixSequence(client, table, column) {
    const seq = await client.query('SELECT pg_get_serial_sequence($1, $2) AS seq', [table, column]);
    if (!seq.rows[0].seq) {
        return;
    }
    const max = await client.query(`SELECT COALESCE(MAX(${column}), 0) AS max FROM ${table}`);
    const maxValue = Number(max.rows[0].max);
    await client.query('SELECT setval($1, $2, $3)', [seq.rows[0].seq, maxValue > 0 ? maxValue : 1, maxValue > 0]);
}

async function _alarmTableExists(client, table) {
    const result = await client.query(`SELECT to_regclass('${table}') IS NOT NULL AS exist`);
    return !!result.rows[0].exist;
}

const ALARM_STATE_COLUMNS = 'nametype, type, status, ontime, offtime, acktime';
const ALARM_CHRONICLE_COLUMNS = 'sn, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value';

async function getAlarmState(pid) {
    const result = await pool.query(`SELECT ${ALARM_STATE_COLUMNS} FROM alarmstate WHERE project_id = $1 ORDER BY nametype`, [_alarmPid(pid)]);
    return result.rows.map(_mapAlarmStateRow);
}

async function setAlarmRows(rows, pid) {
    const targetPid = _alarmPid(pid);
    await _alarmTx(async (client) => {
        for (const row of (rows || [])) {
            await client.query(`INSERT INTO alarmstate (nametype, project_id, type, status, ontime, offtime, acktime) VALUES ($1, $2, $3, $4, $5, $6, $7)
                ON CONFLICT (nametype, project_id) DO UPDATE SET type = EXCLUDED.type, status = EXCLUDED.status,
                ontime = EXCLUDED.ontime, offtime = EXCLUDED.offtime, acktime = EXCLUDED.acktime`,
                [row.nametype, targetPid, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime)]);
            const updated = await client.query(`UPDATE alarmchronicle SET type = $1, status = $2, text = $3, grp = $4, offtime = $5, acktime = $6, userack = $7, value = $8
                WHERE project_id = $9 AND nametype = $10 AND ontime = $11`,
                [_alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.text), _alarmVal(row.grp), _alarmVal(row.offtime),
                 _alarmVal(row.acktime), _alarmVal(row.userack), _alarmVal(row.value), targetPid, row.nametype, _alarmVal(row.ontime)]);
            if (!updated.rowCount) {
                await client.query(`INSERT INTO alarmchronicle (project_id, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                    [targetPid, row.nametype, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.text), _alarmVal(row.grp),
                     _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime), _alarmVal(row.userack), _alarmVal(row.value)]);
            }
            if (row.toremove) {
                await client.query('DELETE FROM alarmstate WHERE nametype = $1 AND project_id = $2', [row.nametype, targetPid]);
            }
        }
    });
}

async function getAlarmHistory(from, to, pid) {
    const result = await pool.query(`SELECT ${ALARM_CHRONICLE_COLUMNS} FROM alarmchronicle WHERE project_id = $1 AND ontime BETWEEN $2 AND $3 ORDER BY ontime DESC`,
        [_alarmPid(pid), from, to]);
    return result.rows.map(_mapAlarmChronicleRow);
}

async function clearAlarms(all, pid) {
    const targetPid = _alarmPid(pid);
    await _alarmTx(async (client) => {
        await client.query('DELETE FROM alarmstate WHERE project_id = $1', [targetPid]);
        if (all) {
            await client.query('DELETE FROM alarmchronicle WHERE project_id = $1', [targetPid]);
        }
    });
}

async function clearAlarmsHistoryBefore(before, pid) {
    await pool.query('DELETE FROM alarmchronicle WHERE project_id = $1 AND ontime < $2', [_alarmPid(pid), before]);
}

async function removeAlarmState(nametype, pid) {
    await pool.query('DELETE FROM alarmstate WHERE nametype = $1 AND project_id = $2', [nametype, _alarmPid(pid)]);
}

async function getAlarmMarker() {
    const result = await pool.query('SELECT value FROM alarmmeta WHERE name = $1', ['legacyCopied']);
    return result.rows.length ? result.rows[0].value : null;
}

async function setAlarmMarker() {
    await pool.query(`INSERT INTO alarmmeta (name, value) VALUES ($1, $2)
        ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, ['legacyCopied', new Date().toISOString()]);
}

async function _insertAlarmStateRow(client, row, targetPid) {
    await client.query(`INSERT INTO alarmstate (nametype, project_id, type, status, ontime, offtime, acktime) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.nametype, targetPid, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime)]);
}

async function _insertAlarmChronicleRow(client, row, targetPid, preserveSn) {
    const values = [targetPid, row.nametype, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.text), _alarmVal(row.grp),
        _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime), _alarmVal(row.userack), _alarmVal(row.value)];
    if (preserveSn && row.sn !== undefined && row.sn !== null) {
        await client.query(`INSERT INTO alarmchronicle (sn, project_id, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`, [row.sn].concat(values));
    } else {
        await client.query(`INSERT INTO alarmchronicle (project_id, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`, values);
    }
}

async function importLegacyAlarms(stateRows, chronicleRows, pid) {
    const targetPid = _alarmPid(pid);
    return _alarmTx(async (client) => {
        const stateCount = await client.query('SELECT count(*)::int AS count FROM alarmstate WHERE project_id = $1', [targetPid]);
        const chronicleCount = await client.query('SELECT count(*)::int AS count FROM alarmchronicle WHERE project_id = $1', [targetPid]);
        if (stateCount.rows[0].count || chronicleCount.rows[0].count) {
            return { copied: false, state: 0, chronicle: 0 };
        }
        for (const row of (stateRows || [])) {
            await _insertAlarmStateRow(client, row, targetPid);
        }
        for (const row of (chronicleRows || [])) {
            await _insertAlarmChronicleRow(client, row, targetPid, true);
        }
        await _fixSequence(client, AlarmTableType.CHRONICLE, 'sn');
        return { copied: true, state: (stateRows || []).length, chronicle: (chronicleRows || []).length };
    });
}

async function exportAlarmTables() {
    const projects = (await pool.query('SELECT id, name FROM projects ORDER BY id')).rows;
    const state = (await pool.query(`SELECT ${ALARM_STATE_COLUMNS}, project_id FROM alarmstate ORDER BY project_id, nametype`)).rows.map(_mapAlarmStateRow);
    const chronicle = (await pool.query(`SELECT ${ALARM_CHRONICLE_COLUMNS.replace('sn, ', 'sn, project_id, ')} FROM alarmchronicle ORDER BY project_id, sn`)).rows.map(_mapAlarmChronicleRow);
    const schedulers = (await pool.query(`SELECT ${SCHEDULER_COLUMNS}, project_id FROM schedulerstate ORDER BY project_id, id`)).rows
        .map(row => Object.assign({}, row, { project_id: _alarmNum(row.project_id) }));
    return {
        projects: projects, state: state, chronicle: chronicle, marker: await getAlarmMarker(),
        schedulers: schedulers, schedulerMarker: await getStoreMeta(SCHEDULER_COPIED_MARKER)
    };
}

async function importAlarmTables(data) {
    data = data || {};
    await _alarmTx(async (client) => {
        const byName = {};
        const byId = {};
        (await client.query('SELECT id, name FROM projects')).rows.forEach(row => { byName[row.name] = row.id; byId[row.id] = row.name; });
        const mapping = {};
        async function resolveProject(sourceId, name) {
            if (name) {
                if (byName[name] !== undefined) {
                    if (sourceId !== undefined && sourceId !== null) mapping[sourceId] = byName[name];
                    return byName[name];
                }
                let targetId;
                if (sourceId !== undefined && sourceId !== null && byId[sourceId] === undefined) {
                    const created = await client.query('INSERT INTO projects (id, name, title) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING id', [sourceId, name, name]);
                    if (created.rows.length) {
                        targetId = created.rows[0].id;
                    }
                }
                if (targetId === undefined) {
                    const created = await client.query('INSERT INTO projects (name, title) VALUES ($1, $2) RETURNING id', [name, name]);
                    targetId = created.rows[0].id;
                }
                byName[name] = targetId; byId[targetId] = name;
                if (sourceId !== undefined && sourceId !== null) mapping[sourceId] = targetId;
                return targetId;
            }
            if (sourceId === undefined || sourceId === null) {
                return null;
            }
            if (mapping[sourceId] !== undefined) {
                return mapping[sourceId];
            }
            if (byId[sourceId] !== undefined) {
                mapping[sourceId] = sourceId;
                return sourceId;
            }
            return resolveProject(sourceId, 'project_' + sourceId);
        }
        for (const prj of (data.projects || [])) {
            await resolveProject(prj.id, prj.name);
        }
        const rowProject = async (row) => {
            const name = row.project_name || row.project || null;
            if (name || (row.project_id !== undefined && row.project_id !== null && mapping[row.project_id] === undefined)) {
                return resolveProject(row.project_id, name);
            }
            return mapping[row.project_id];
        };
        await client.query('DELETE FROM alarmstate');
        await client.query('DELETE FROM alarmchronicle');
        for (const row of (data.state || [])) {
            const targetPid = await rowProject(row);
            if (targetPid === null || targetPid === undefined) continue;
            await _insertAlarmStateRow(client, row, targetPid);
        }
        for (const row of (data.chronicle || [])) {
            const targetPid = await rowProject(row);
            if (targetPid === null || targetPid === undefined) continue;
            await _insertAlarmChronicleRow(client, row, targetPid, true);
        }
        await client.query('DELETE FROM alarmmeta');
        if (data.marker !== undefined && data.marker !== null) {
            await client.query('INSERT INTO alarmmeta (name, value) VALUES ($1, $2)', ['legacyCopied', data.marker]);
        }
        // scheduler state (spec 021): replaced only when the export carries it
        if (Array.isArray(data.schedulers)) {
            await client.query('DELETE FROM schedulerstate');
            for (const row of data.schedulers) {
                const targetPid = await rowProject(row);
                if (targetPid === null || targetPid === undefined) continue;
                await _insertSchedulerRow(client, row, targetPid);
            }
        }
        if (data.schedulerMarker !== undefined && data.schedulerMarker !== null) {
            await _setStoreMeta(client, SCHEDULER_COPIED_MARKER, data.schedulerMarker);
        }
        await _fixSequence(client, 'projects', 'id');
        await _fixSequence(client, AlarmTableType.CHRONICLE, 'sn');
    });
}

async function exportAlarmProject(pid, options = {}) {
    const targetPid = _alarmPid(pid);
    const state = (await pool.query(`SELECT ${ALARM_STATE_COLUMNS} FROM alarmstate WHERE project_id = $1 ORDER BY nametype`, [targetPid])).rows.map(_mapAlarmStateRow);
    const chronicle = options.history
        ? (await pool.query(`SELECT ${ALARM_CHRONICLE_COLUMNS} FROM alarmchronicle WHERE project_id = $1 ORDER BY sn`, [targetPid])).rows.map(_mapAlarmChronicleRow)
        : [];
    // the schedulers of the project, without the run guard (a copy runs its own slots)
    const schedulers = (await pool.query(`SELECT ${SCHEDULER_COLUMNS} FROM schedulerstate WHERE project_id = $1 ORDER BY id`, [targetPid])).rows
        .map(row => Object.assign({}, row, { last_run: null }));
    return { state: state, chronicle: chronicle, schedulers: schedulers };
}

async function importAlarmProject(data, pid) {
    const targetPid = _alarmPid(pid);
    data = data || {};
    await _alarmTx(async (client) => {
        await client.query('DELETE FROM alarmstate WHERE project_id = $1', [targetPid]);
        for (const row of (data.state || [])) {
            await _insertAlarmStateRow(client, row, targetPid);
        }
        // an array chronicle (even empty, e.g. history: false) replaces the target history;
        // a missing chronicle leaves it untouched
        if (Array.isArray(data.chronicle)) {
            await client.query('DELETE FROM alarmchronicle WHERE project_id = $1', [targetPid]);
            for (const row of data.chronicle) {
                await _insertAlarmChronicleRow(client, row, targetPid, false);
            }
        }
        if (Array.isArray(data.schedulers)) {
            await client.query('DELETE FROM schedulerstate WHERE project_id = $1', [targetPid]);
            for (const row of data.schedulers) {
                await _insertSchedulerRow(client, row, targetPid);
            }
        }
    });
}

/**
 * Scheduler state (spec 021, ADR-009): one row per scheduler and project. `data` and `last_run`
 * are JSON text; the methods give and take them parsed. No fuxa_project NOTIFY (operational rows).
 */
const SCHEDULER_COLUMNS = 'id, data, last_run, created_at, updated_at';

function _schedulerJson(text) {
    if (text === null || text === undefined || text === '') {
        return null;
    }
    try {
        return JSON.parse(text);
    } catch (err) {
        return null;
    }
}

function _schedulerOf(row) {
    return { id: row.id, data: _schedulerJson(row.data), lastRun: _schedulerJson(row.last_run) || {} };
}

async function _insertSchedulerRow(client, row, targetPid) {
    const now = new Date().toISOString();
    await client.query(`INSERT INTO schedulerstate (id, project_id, data, last_run, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (project_id, id) DO NOTHING`,
        [row.id, targetPid, _alarmVal(row.data), _alarmVal(row.last_run), row.created_at || now, row.updated_at || now]);
}

async function getSchedulers(pid) {
    const result = await pool.query(`SELECT ${SCHEDULER_COLUMNS} FROM schedulerstate WHERE project_id = $1 ORDER BY id`, [_alarmPid(pid)]);
    return result.rows.map(_schedulerOf);
}

async function getScheduler(id, pid) {
    const result = await pool.query(`SELECT ${SCHEDULER_COLUMNS} FROM schedulerstate WHERE project_id = $1 AND id = $2`, [_alarmPid(pid), id]);
    return result.rows.length ? _schedulerOf(result.rows[0]) : null;
}

async function setScheduler(id, data, pid) {
    const now = new Date().toISOString();
    const result = await pool.query(`INSERT INTO schedulerstate (id, project_id, data, last_run, created_at, updated_at) VALUES ($1, $2, $3, NULL, $4, $4)
        ON CONFLICT (project_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        [id, _alarmPid(pid), JSON.stringify(data), now]);
    return { changes: result.rowCount };
}

async function deleteScheduler(id, pid) {
    const result = await pool.query('DELETE FROM schedulerstate WHERE project_id = $1 AND id = $2', [_alarmPid(pid), id]);
    return { changes: result.rowCount };
}

/**
 * Run guard of a scheduler slot (spec 021, design §5.4): the row is locked (FOR UPDATE), so of two
 * servers firing the same slot one records it and runs, the other finds it and does not. A scheduler
 * that is not stored is not guarded (true).
 */
async function claimSchedulerSlot(id, key, slotMs, pid) {
    const targetPid = _alarmPid(pid);
    return _alarmTx(async (client) => {
        const result = await client.query('SELECT last_run FROM schedulerstate WHERE project_id = $1 AND id = $2 FOR UPDATE', [targetPid, id]);
        if (!result.rows.length) {
            return true;
        }
        const lastRun = _schedulerJson(result.rows[0].last_run) || {};
        if (typeof lastRun[key] === 'number' && lastRun[key] >= slotMs) {
            return false;
        }
        lastRun[key] = slotMs;
        await client.query('UPDATE schedulerstate SET last_run = $1 WHERE project_id = $2 AND id = $3', [JSON.stringify(lastRun), targetPid, id]);
        return true;
    });
}

async function getStoreMeta(name) {
    const result = await pool.query('SELECT value FROM storemeta WHERE name = $1', [name]);
    return result.rows.length ? result.rows[0].value : null;
}

async function _setStoreMeta(client, name, value) {
    await client.query(`INSERT INTO storemeta (name, value) VALUES ($1, $2)
        ON CONFLICT (name) DO UPDATE SET value = excluded.value`, [name, value]);
}

/**
 * One-time copy of the rows of scheduler.db under a project (spec 021): rows the project already
 * has are kept; the marker is inserted first in the same transaction: a second server starting at
 * the same time waits on that row, then finds it and copies nothing
 * @param {*} rows [{ id, data (JSON text) }]
 */
async function importLegacySchedulers(rows, pid) {
    const targetPid = _alarmPid(pid);
    return _alarmTx(async (client) => {
        const marker = await client.query(`INSERT INTO storemeta (name, value) VALUES ($1, $2)
            ON CONFLICT (name) DO NOTHING RETURNING name`, [SCHEDULER_COPIED_MARKER, new Date().toISOString()]);
        if (!marker.rows.length) {
            return { copied: false, rows: 0 };
        }
        for (const row of (rows || [])) {
            await _insertSchedulerRow(client, { id: row.id, data: row.data, created_at: row.created_at, updated_at: row.updated_at }, targetPid);
        }
        return { copied: true, rows: (rows || []).length };
    });
}

/**
 * Element visibility (spec 008; views spec 017): each distinct bound name is resolved in the
 * catalogue (ADR-002 of spec 017) and decided inside its own SAVEPOINT of one read-only
 * transaction with a statement timeout (ADR-003):
 * - a function with the name (exact case) is called as in spec 008, one parameterized query
 *   (unnest + LATERAL) per function; a NULL result counts as not visible;
 * - otherwise a table or view with the name (database folding, to_regclass) is read as rule rows
 *   and decided by runtime/project/visibility-rules;
 * - otherwise, or on any error, the name's elements are hidden and the failure is logged.
 * The name comes from the project configuration, is validated as an optionally
 * schema-qualified identifier and quoted; every value is a parameter. When every name fails the
 * promise rejects with the first error, as before spec 017 (the API answers fail-closed).
 */
const VISIBILITY_FN_TIMEOUT_MS = 5000;

function _quotePgIdentifier(name) {
    return '"' + String(name).replace(/"/g, '""') + '"';
}

function _visibilityFnName(fn) {
    const parsed = visibilityRules.parseName(fn);
    if (!parsed) {
        throw new Error(`invalid visibility function name '${fn}'`);
    }
    return (parsed.schema ? `"${parsed.schema}".` : '') + `"${parsed.name}"`;
}

/** The bound name as a function or a relation of the catalogue, or null when it is neither */
async function _resolveVisibilityName(client, fn) {
    const fnSql = _visibilityFnName(fn);
    const parsed = visibilityRules.parseName(fn);
    const fnFound = await client.query(
        `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE p.proname = $1
            AND (CASE WHEN $2::text IS NULL THEN n.nspname = ANY (current_schemas(true)) ELSE n.nspname = $2::text END)
          LIMIT 1`, [parsed.name, parsed.schema]);
    if (fnFound.rows.length) {
        return { kind: 'function', sql: fnSql };
    }
    const relation = await client.query(
        `SELECT n.nspname AS schema, c.relname AS name,
                EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'groups'
                           AND a.attnum > 0 AND NOT a.attisdropped) AS has_groups
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.oid = to_regclass($1) AND c.relkind IN ('r', 'v', 'm', 'p', 'f')`, [String(fn).trim()]);
    if (relation.rows.length) {
        const found = relation.rows[0];
        return {
            kind: 'relation',
            sql: _quotePgIdentifier(found.schema) + '.' + _quotePgIdentifier(found.name),
            hasGroups: found.has_groups === true
        };
    }
    return null;
}

async function evalElementVisibility(bindings, identity, projectName, viewId) {
    const visibility = {};
    const groups = new Map();
    for (const binding of (bindings || [])) {
        if (!binding || !binding.id || !binding.fn) {
            continue;
        }
        if (!groups.has(binding.fn)) {
            groups.set(binding.fn, []);
        }
        groups.get(binding.fn).push(binding.id);
    }
    if (!groups.size) {
        return { evaluated: true, visibility: visibility };
    }
    const who = visibilityRules.normalizeIdentity(identity);
    let firstError = null;
    let decided = 0;
    const client = await pool.connect();
    try {
        await client.query('BEGIN READ ONLY');
        await client.query(`SET LOCAL statement_timeout = ${VISIBILITY_FN_TIMEOUT_MS}`);
        for (const [fn, ids] of groups) {
            await client.query('SAVEPOINT fuxa_visibility');
            try {
                const target = await _resolveVisibilityName(client, fn);
                if (!target) {
                    throw new Error(`visibility name '${fn}' is neither a function nor a table or view`);
                }
                const decisions = {};
                if (target.kind === 'function') {
                    const result = await client.query(
                        `SELECT e.id AS id, f.visible AS visible FROM unnest($6::text[]) AS e(id)
                         CROSS JOIN LATERAL (SELECT ${target.sql}($1::text, $2::int, $3::text[], $4::text, $5::text, e.id) AS visible) f`,
                        [who.username, who.groups, who.roles, projectName || '', viewId || '', ids]);
                    for (const row of result.rows) {
                        decisions[row.id] = row.visible === true;
                    }
                } else {
                    const result = await client.query(
                        `SELECT element_id, username, role, visible${target.hasGroups ? ', "groups"' : ''} FROM ${target.sql}
                          WHERE project = $1 AND view_id = $2 AND element_id = ANY ($3::text[])`,
                        [projectName || '', viewId || '', ids]);
                    Object.assign(decisions, visibilityRules.decide(result.rows, who, ids));
                }
                await client.query('RELEASE SAVEPOINT fuxa_visibility');
                Object.assign(visibility, decisions);
                decided++;
            } catch (err) {
                await client.query('ROLLBACK TO SAVEPOINT fuxa_visibility');
                if (logger) {
                    logger.error(`element visibility: '${fn}' failed, bound elements stay hidden: ${err && err.message ? err.message : err}`);
                }
                firstError = firstError || err;
                ids.forEach(id => { visibility[id] = false; });
            }
        }
        if (!decided) {
            throw firstError;
        }
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    return { evaluated: true, visibility: visibility };
}

/**
 * Plugin list of the project store (spec 018): store-wide tables plugins / storemeta
 */
async function getPluginList() {
    const marker = await pool.query('SELECT value FROM storemeta WHERE name = $1', [pluginEntries.RECORDED_MARKER]);
    const rows = await pool.query('SELECT name, version, value, updated FROM plugins ORDER BY name');
    return { recorded: marker.rows.length > 0, entries: rows.rows.map(pluginEntries.fromRow) };
}

async function setPluginEntry(entry) {
    if (!pluginEntries.isValidEntry(entry)) {
        throw new Error('invalid plugin entry');
    }
    await pool.query(`INSERT INTO plugins (name, version, value, updated) VALUES ($1, $2, $3, $4)
        ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version, value = EXCLUDED.value, updated = EXCLUDED.updated`,
        pluginEntries.toRow(entry));
    await _notifyPlugins();
}

async function removePluginEntry(name) {
    await pool.query('DELETE FROM plugins WHERE name = $1', [String(name)]);
    await _notifyPlugins();
}

async function seedPluginList(entries) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const marker = await client.query(`INSERT INTO storemeta (name, value) VALUES ($1, $2)
            ON CONFLICT (name) DO NOTHING RETURNING name`, [pluginEntries.RECORDED_MARKER, new Date().toISOString()]);
        if (!marker.rows.length) {
            await client.query('ROLLBACK');
            return false;
        }
        for (const entry of (entries || []).filter(pluginEntries.isValidEntry)) {
            await client.query(`INSERT INTO plugins (name, version, value, updated) VALUES ($1, $2, $3, $4)
                ON CONFLICT (name) DO NOTHING`, pluginEntries.toRow(entry));
        }
        await client.query('COMMIT');
        return true;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    init: init,
    close: close,
    getSection: getSection,
    setSections: setSections,
    setSection: setSection,
    deleteSection: deleteSection,
    setDefault: setDefault,
    TableType: TableType,
    exportTables: exportTables,
    importTables: importTables,
    exportProject: exportProject,
    importProject: importProject,
    renameProject: renameProject,
    deleteProject: deleteProject,
    getProjectId: getProjectId,
    getProjectPermission: getProjectPermission,
    setProjectPermission: setProjectPermission,
    clearProject: clearProject,
    describe: describe,
    testConnection: testConnection,
    listProjects: listProjects,
    queryAsReader: queryAsReader,
    listen: listen,
    listenPresence: listenPresence,
    isChangeForProject: isChangeForProject,
    isUnsafeReader: isUnsafeReader,
    withInitLock: withInitLock,
    withItemLock: withItemLock,
    INSTANCE_ID: INSTANCE_ID,
    // for the migration tool
    getConnectionOptions: getConnectionOptions,
    notifySecurity: notifySecurity,
    notifyPresence: notifyPresence,
    SCHEMA_FILE: SCHEMA_FILE,
    AlarmTableType: AlarmTableType,
    getAlarmState: getAlarmState,
    setAlarmRows: setAlarmRows,
    getAlarmHistory: getAlarmHistory,
    clearAlarms: clearAlarms,
    clearAlarmsHistoryBefore: clearAlarmsHistoryBefore,
    removeAlarmState: removeAlarmState,
    getAlarmMarker: getAlarmMarker,
    setAlarmMarker: setAlarmMarker,
    importLegacyAlarms: importLegacyAlarms,
    exportAlarmTables: exportAlarmTables,
    importAlarmTables: importAlarmTables,
    exportAlarmProject: exportAlarmProject,
    importAlarmProject: importAlarmProject,
    getSchedulers: getSchedulers,
    getScheduler: getScheduler,
    setScheduler: setScheduler,
    deleteScheduler: deleteScheduler,
    getStoreMeta: getStoreMeta,
    claimSchedulerSlot: claimSchedulerSlot,
    importLegacySchedulers: importLegacySchedulers,
    evalElementVisibility: evalElementVisibility,
    getPluginList: getPluginList,
    setPluginEntry: setPluginEntry,
    removePluginEntry: removePluginEntry,
    seedPluginList: seedPluginList,
};