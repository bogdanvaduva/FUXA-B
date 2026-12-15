#!/usr/bin/env node
/**
 *  Copy the FUXA project storage from SQLite (project.fuxap.db) to PostgreSQL
 *  See docs/storage-migration.md
 *
 *  node scripts/migrate-storage.js --from sqlite --to postgres \
 *      [--sqlite-path ./_appdata/project.fuxap.db] [--settings ./_appdata/settings.js] \
 *      [--pg-host localhost] [--pg-port 5432] [--pg-db fuxa] [--pg-user fuxa] [--pg-password ...] \
 *      [--pg-schema public] [--pg-ssl] [--force] [--verify] [--verify-only]
 *
 *  All the projects of the store are copied (the `projects` table, project_id remapped);
 *  an old SQLite file without the `projects` table is copied as the project 'default'.
 *  The SQLite file is opened read-only, the copy is one PostgreSQL transaction.
 *  Exit code: 0 done, 1 failed (nothing written), 2 invalid arguments or target not empty
 */

'use strict';

const fs = require('fs');
const path = require('path');
const nopt = require('nopt');
const sqlite3 = require('sqlite3');
const { Pool } = require('pg');
const { TableType, AlarmTableType, SchedulerTableType, SCHEDULER_COPIED_MARKER } = require('../runtime/project/storage/tables');
const pgStorage = require('../runtime/project/storage/postgres');

const knownOpts = {
    'from': String,
    'to': String,
    'sqlite-path': path,
    'settings': path,
    'pg-host': String,
    'pg-port': Number,
    'pg-db': String,
    'pg-user': String,
    'pg-password': String,
    'pg-schema': String,
    'pg-ssl': Boolean,
    'force': Boolean,
    'verify': Boolean,
    'verify-only': Boolean,
    'help': Boolean,
};
const shortHands = { 'h': ['--help'] };

const EXIT_FAILED = 1;
const EXIT_REFUSED = 2;

class UsageError extends Error {}

// copy order: the projects first (foreign keys), then the TableType order
const TABLES = Object.values(TableType);
// alarm state/history (spec 007), copied after the key/value tables through the same project map
const ALARM_TABLES = [AlarmTableType.STATE, AlarmTableType.CHRONICLE];
const ALARM_STATE_COLUMNS = 'nametype, type, status, ontime, offtime, acktime';
const ALARM_CHRONICLE_COLUMNS = 'sn, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value';
// scheduler state (spec 021, ADR-009), copied after the alarm tables through the same project map
const SCHEDULER_TABLE = SchedulerTableType.STATE;
const SCHEDULER_COLUMNS = 'id, data, last_run, created_at, updated_at';

function usage() {
    return [
        'Copy the FUXA project storage from SQLite to PostgreSQL',
        '',
        'node scripts/migrate-storage.js --from sqlite --to postgres [options]',
        '',
        '  --sqlite-path <file>   source, default _appdata/project.fuxap.db',
        '  --settings <file>      read the target from storage.postgres of this settings.js',
        '                         (default _appdata/settings.js if it exists)',
        '  --pg-host --pg-port --pg-db --pg-user --pg-password --pg-schema --pg-ssl',
        '                         target, override the settings (password also from PGPASSWORD)',
        '  --force                empty the target tables first if they are not empty',
        '  --verify               after the copy compare every row of the two databases',
        '  --verify-only          only compare, copy nothing',
    ].join('\n');
}

function log(msg) {
    process.stdout.write(msg + '\n');
}

/**
 * Target settings: storage.postgres from settings.js, then the --pg-* options
 */
function getTargetSettings(args) {
    var postgres = {};
    var settingsFile = args.settings;
    if (!settingsFile) {
        const defaultFile = path.resolve(__dirname, '..', '_appdata', 'settings.js');
        if (fs.existsSync(defaultFile)) {
            settingsFile = defaultFile;
        }
    } else if (!fs.existsSync(settingsFile)) {
        throw new UsageError(`settings file '${settingsFile}' not found`);
    }
    if (settingsFile) {
        const fileSettings = require(settingsFile);
        if (fileSettings.storage && fileSettings.storage.postgres) {
            postgres = Object.assign({}, fileSettings.storage.postgres);
        }
    }
    const map = { 'pg-host': 'host', 'pg-port': 'port', 'pg-db': 'database', 'pg-user': 'user', 'pg-password': 'password', 'pg-schema': 'schema', 'pg-ssl': 'ssl' };
    Object.keys(map).forEach(key => {
        if (args[key] !== undefined) {
            postgres[map[key]] = args[key];
        }
    });
    if (!postgres.password && process.env.PGPASSWORD) {
        postgres.password = process.env.PGPASSWORD;
    }
    return { storage: { type: 'postgres', postgres: postgres } };
}

// SQLite helpers (read-only)
function openSqlite(file) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, err => err ? reject(err) : resolve(db));
    });
}

function sqliteAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
    });
}

function closeSqlite(db) {
    return new Promise(resolve => db.close(() => resolve()));
}

async function sqliteTables(db) {
    const rows = await sqliteAll(db, "SELECT name FROM sqlite_master WHERE type = 'table'");
    return rows.map(row => row.name);
}

const DEFAULT_PROJECT = 'default';
const DEFAULT_PERMISSION = '{"groups":255,"roles":[]}';

/**
 * Projects of the source in id order: [{ id, name, title, permission }].
 * An old SQLite file (before the single store, no `projects` table) is one project, 'default':
 * its rows get the id null.
 */
async function readSourceProjects(db, tables) {
    if (!tables.includes('projects')) {
        return [{ id: null, name: DEFAULT_PROJECT, title: DEFAULT_PROJECT, permission: DEFAULT_PERMISSION }];
    }
    const columns = await sqliteAll(db, "SELECT name FROM pragma_table_info('projects')");
    const permission = columns.some(col => col.name === 'permission') ? 'permission' : 'NULL AS permission';
    return sqliteAll(db, `SELECT id, name, title, ${permission} FROM projects ORDER BY id`);
}

/**
 * Rows of a source table of one project in rowid order (the order FUXA reads them), with the devices legacy columns
 */
function readSourceRows(db, table, project) {
    const columns = table === TableType.DEVICES ? 'name, value, connection, cntid, cntpwd' : 'name, value';
    if (project.id === null) {
        return sqliteAll(db, `SELECT ${columns} FROM ${table} ORDER BY rowid`);
    }
    return sqliteAll(db, `SELECT ${columns} FROM ${table} WHERE project_id = ? ORDER BY rowid`, [project.id]);
}

function readTargetRows(client, table, projectId) {
    const columns = table === TableType.DEVICES ? 'name, value::text AS value, connection, cntid, cntpwd' : 'name, value::text AS value';
    return client.query(`SELECT ${columns} FROM ${table} WHERE project_id = $1 ORDER BY seq`, [projectId]).then(result => result.rows);
}

function readSourceAlarmRows(db, table, project) {
    const columns = table === AlarmTableType.STATE ? ALARM_STATE_COLUMNS : ALARM_CHRONICLE_COLUMNS;
    const order = table === AlarmTableType.STATE ? 'nametype' : 'ontime, sn';
    if (project.id === null) {
        return sqliteAll(db, `SELECT ${columns} FROM ${table} ORDER BY ${order}`);
    }
    return sqliteAll(db, `SELECT ${columns} FROM ${table} WHERE project_id = ? ORDER BY ${order}`, [project.id]);
}

async function sourceAlarmMarker(db, tables) {
    if (!tables.includes(AlarmTableType.META)) {
        return null;
    }
    const rows = await sqliteAll(db, 'SELECT value FROM alarmmeta WHERE name = ?', ['legacyCopied']);
    return rows.length ? rows[0].value : null;
}

function readSourceSchedulerRows(db, project) {
    if (project.id === null) {
        return sqliteAll(db, `SELECT ${SCHEDULER_COLUMNS} FROM ${SCHEDULER_TABLE} ORDER BY id`);
    }
    return sqliteAll(db, `SELECT ${SCHEDULER_COLUMNS} FROM ${SCHEDULER_TABLE} WHERE project_id = ? ORDER BY id`, [project.id]);
}

async function sourceSchedulerMarker(db, tables) {
    if (!tables.includes('storemeta')) {
        return null;
    }
    const rows = await sqliteAll(db, 'SELECT value FROM storemeta WHERE name = ?', [SCHEDULER_COPIED_MARKER]);
    return rows.length ? rows[0].value : null;
}

async function targetSchedulerMarker(client) {
    const result = await client.query('SELECT value FROM storemeta WHERE name = $1', [SCHEDULER_COPIED_MARKER]);
    return result.rows.length ? result.rows[0].value : null;
}

function schedulerRowValues(row) {
    return [row.id, row.data, row.last_run];
}

async function targetAlarmMarker(client) {
    const exist = await client.query(`SELECT to_regclass('${AlarmTableType.META}') IS NOT NULL AS exist`);
    if (!exist.rows[0].exist) {
        return null;
    }
    const result = await client.query('SELECT value FROM alarmmeta WHERE name = $1', ['legacyCopied']);
    return result.rows.length ? result.rows[0].value : null;
}

function alarmRowValues(row, table) {
    const num = value => (value === null || value === undefined) ? null : Number(value);
    if (table === AlarmTableType.STATE) {
        return [row.nametype, row.type, row.status, num(row.ontime), num(row.offtime), num(row.acktime)];
    }
    return [num(row.sn), row.nametype, row.type, row.status, row.text, row.grp,
        num(row.ontime), num(row.offtime), num(row.acktime), row.userack, row.value];
}

async function targetProjectIds(client) {
    const result = await client.query('SELECT id, name FROM projects');
    const ids = {};
    result.rows.forEach(row => { ids[row.name] = row.id; });
    return ids;
}

async function openTarget(settings) {
    const connection = pgStorage.getConnectionOptions(settings);
    const pool = new Pool(connection.options);
    pool.on('error', () => {});
    const where = `${connection.options.user}@${connection.options.host}:${connection.options.port}/${connection.options.database}` +
        (connection.schema ? ` schema ${connection.schema}` : '');
    try {
        await pool.query('SELECT 1');
    } catch (err) {
        await pool.end().catch(() => {});
        throw new Error(`cannot connect to PostgreSQL ${where}: ${err.message}`);
    }
    return { pool: pool, schema: connection.schema, where: where };
}

/**
 * Copy all the tables in one transaction, rollback on any error
 */
async function migrate(source, target, force) {
    const sourceTables = await sqliteTables(source);
    const projects = await readSourceProjects(source, sourceTables);
    const client = await target.pool.connect();
    const counts = {};
    try {
        await client.query('BEGIN');
        if (target.schema) {
            await client.query(`CREATE SCHEMA IF NOT EXISTS ${target.schema}`);
        }
        await client.query(fs.readFileSync(pgStorage.SCHEMA_FILE, 'utf8'));

        const notEmpty = [];
        for (const table of TABLES) {
            const result = await client.query(`SELECT count(*)::int AS count FROM ${table}`);
            if (result.rows[0].count > 0) {
                notEmpty.push(`${table} (${result.rows[0].count})`);
            }
        }
        for (const table of ALARM_TABLES.concat([SCHEDULER_TABLE])) {
            const result = await client.query(`SELECT count(*)::int AS count FROM ${table}`);
            if (result.rows[0].count > 0) {
                notEmpty.push(`${table} (${result.rows[0].count})`);
            }
        }
        if (notEmpty.length) {
            if (!force) {
                const err = new UsageError(`target tables not empty: ${notEmpty.join(', ')}. Use --force to replace their content.`);
                throw err;
            }
            log(`--force: emptying the target tables ${notEmpty.join(', ')}`);
            for (const table of TABLES) {
                await client.query(`DELETE FROM ${table}`);
            }
            // alarm rows reference projects: empty them before deleting projects below
            for (const table of ALARM_TABLES.concat([AlarmTableType.META, SCHEDULER_TABLE])) {
                await client.query(`DELETE FROM ${table}`);
            }
            await client.query('DELETE FROM projects WHERE NOT (name = ANY($1))', [projects.map(prj => prj.name)]);
        }

        // projects: same names, the target assigns the ids
        const ids = {};
        for (const prj of projects) {
            const result = await client.query('INSERT INTO projects (name, title, permission) VALUES ($1, $2, $3) ' +
                'ON CONFLICT (name) DO UPDATE SET title = EXCLUDED.title, permission = EXCLUDED.permission RETURNING id',
                [prj.name, prj.title, prj.permission]);
            ids[prj.name] = result.rows[0].id;
        }
        log(`  projects: ${projects.map(prj => prj.name).join(', ')}`);

        for (const table of TABLES) {
            if (!sourceTables.includes(table)) {
                log(`  ${table}: not in the source, skipped`);
                counts[table] = 0;
                continue;
            }
            counts[table] = 0;
            for (const prj of projects) {
                const rows = await readSourceRows(source, table, prj);
                for (const row of rows) {
                    try {
                        if (table === TableType.DEVICES) {
                            await client.query(`INSERT INTO ${table} (name, project_id, value, connection, cntid, cntpwd) VALUES ($1, $2, $3, $4, $5, $6)`,
                                [row.name, ids[prj.name], row.value, row.connection, row.cntid, row.cntpwd]);
                        } else {
                            await client.query(`INSERT INTO ${table} (name, project_id, value) VALUES ($1, $2, $3)`, [row.name, ids[prj.name], row.value]);
                        }
                    } catch (err) {
                        throw new Error(`${table} '${row.name}' (project ${prj.name}): ${err.message}`);
                    }
                }
                counts[table] += rows.length;
            }
            log(`  ${table}: ${counts[table]} rows`);
        }

        const alarmSource = ALARM_TABLES.every(table => sourceTables.includes(table));
        if (!alarmSource) {
            log(`  ${ALARM_TABLES.join('/')}: not in the source, skipped`);
            ALARM_TABLES.forEach(table => { counts[table] = 0; });
        } else {
            for (const table of ALARM_TABLES) {
                counts[table] = 0;
                for (const prj of projects) {
                    const rows = await readSourceAlarmRows(source, table, prj);
                    for (const row of rows) {
                        try {
                            if (table === AlarmTableType.STATE) {
                                await client.query(`INSERT INTO ${table} (${ALARM_STATE_COLUMNS}, project_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                                    [row.nametype, row.type, row.status, row.ontime, row.offtime, row.acktime, ids[prj.name]]);
                            } else {
                                await client.query(`INSERT INTO ${table} (${ALARM_CHRONICLE_COLUMNS}, project_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                                    [row.sn, row.nametype, row.type, row.status, row.text, row.grp, row.ontime, row.offtime, row.acktime, row.userack, row.value, ids[prj.name]]);
                            }
                        } catch (err) {
                            throw new Error(`${table} '${row.nametype}' (project ${prj.name}): ${err.message}`);
                        }
                    }
                    counts[table] += rows.length;
                }
                log(`  ${table}: ${counts[table]} rows`);
            }
            const maxSn = await client.query(`SELECT COALESCE(MAX(sn), 0) AS max FROM ${AlarmTableType.CHRONICLE}`);
            const seqMax = Number(maxSn.rows[0].max);
            await client.query(`SELECT setval(pg_get_serial_sequence('${AlarmTableType.CHRONICLE}', 'sn'), $1, $2)`, [seqMax > 0 ? seqMax : 1, seqMax > 0]);
            const marker = await sourceAlarmMarker(source, sourceTables);
            counts[AlarmTableType.META] = marker === null ? 0 : 1;
            if (marker !== null) {
                await client.query(`INSERT INTO ${AlarmTableType.META} (name, value) VALUES ('legacyCopied', $1)
                    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [marker]);
            }
        }

        if (!sourceTables.includes(SCHEDULER_TABLE)) {
            log(`  ${SCHEDULER_TABLE}: not in the source, skipped`);
            counts[SCHEDULER_TABLE] = 0;
        } else {
            counts[SCHEDULER_TABLE] = 0;
            for (const prj of projects) {
                const rows = await readSourceSchedulerRows(source, prj);
                for (const row of rows) {
                    try {
                        await client.query(`INSERT INTO ${SCHEDULER_TABLE} (${SCHEDULER_COLUMNS}, project_id) VALUES ($1, $2, $3, $4, $5, $6)`,
                            [row.id, row.data, row.last_run, row.created_at, row.updated_at, ids[prj.name]]);
                    } catch (err) {
                        throw new Error(`${SCHEDULER_TABLE} '${row.id}' (project ${prj.name}): ${err.message}`);
                    }
                }
                counts[SCHEDULER_TABLE] += rows.length;
            }
            log(`  ${SCHEDULER_TABLE}: ${counts[SCHEDULER_TABLE]} rows`);
        }
        const schedulerMarker = await sourceSchedulerMarker(source, sourceTables);
        if (schedulerMarker !== null) {
            await client.query(`INSERT INTO storemeta (name, value) VALUES ($1, $2)
                ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [SCHEDULER_COPIED_MARKER, schedulerMarker]);
        }
        await client.query('COMMIT');
        return counts;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Compare every row of every project: same names in the same order, same JSON text, same parsed value
 */
async function verify(source, target) {
    const sourceTables = await sqliteTables(source);
    const projects = await readSourceProjects(source, sourceTables);
    const client = await target.pool.connect();
    const errors = [];
    try {
        const ids = await targetProjectIds(client);
        const missing = projects.filter(prj => ids[prj.name] === undefined);
        missing.forEach(prj => errors.push(`project '${prj.name}' not in PostgreSQL`));
        for (const table of TABLES) {
            let count = 0;
            for (const prj of projects) {
                if (ids[prj.name] === undefined) {
                    continue;
                }
                const where = `${table} (project ${prj.name})`;
                const srows = sourceTables.includes(table) ? await readSourceRows(source, table, prj) : [];
                const trows = await readTargetRows(client, table, ids[prj.name]);
                count += trows.length;
                if (srows.length !== trows.length) {
                    errors.push(`${where}: ${srows.length} rows in SQLite, ${trows.length} in PostgreSQL`);
                    continue;
                }
                for (let i = 0; i < srows.length; i++) {
                    const s = srows[i], t = trows[i];
                    if (s.name !== t.name) {
                        errors.push(`${where}: row ${i} is '${s.name}' in SQLite, '${t.name}' in PostgreSQL`);
                        break;
                    }
                    if (s.value !== t.value) {
                        let same = false;
                        try {
                            same = JSON.stringify(JSON.parse(s.value)) === JSON.stringify(JSON.parse(t.value));
                        } catch (_) {}
                        errors.push(`${where} '${s.name}': value ${same ? 'text differs (same JSON)' : 'differs'}`);
                    }
                    if (table === TableType.DEVICES && (s.connection !== t.connection || s.cntid !== t.cntid || s.cntpwd !== t.cntpwd)) {
                        errors.push(`${where} '${s.name}': legacy columns differ`);
                    }
                }
            }
            log(`  ${table}: ${count} rows ${errors.some(e => e.startsWith(table + ' ')) ? 'DIFFERENT' : 'ok'}`);
        }
        const alarmSource = ALARM_TABLES.every(table => sourceTables.includes(table));
        if (!alarmSource) {
            log(`  ${ALARM_TABLES.join('/')}: not in the source, skipped`);
        } else {
            const targetExist = await client.query(`SELECT to_regclass('${AlarmTableType.STATE}') IS NOT NULL AS exist`);
            for (const table of ALARM_TABLES) {
                let count = 0;
                for (const prj of projects) {
                    if (ids[prj.name] === undefined) {
                        continue;
                    }
                    const where = `${table} (project ${prj.name})`;
                    if (!targetExist.rows[0].exist) {
                        errors.push(`${where}: not in PostgreSQL`);
                        continue;
                    }
                    const columns = table === AlarmTableType.STATE ? ALARM_STATE_COLUMNS : ALARM_CHRONICLE_COLUMNS;
                    const order = table === AlarmTableType.STATE ? 'nametype' : 'ontime, sn';
                    const srows = await readSourceAlarmRows(source, table, prj);
                    const trows = (await client.query(`SELECT ${columns} FROM ${table} WHERE project_id = $1 ORDER BY ${order}`, [ids[prj.name]])).rows;
                    count += trows.length;
                    if (srows.length !== trows.length) {
                        errors.push(`${where}: ${srows.length} rows in SQLite, ${trows.length} in PostgreSQL`);
                        continue;
                    }
                    for (let i = 0; i < srows.length; i++) {
                        if (JSON.stringify(alarmRowValues(srows[i], table)) !== JSON.stringify(alarmRowValues(trows[i], table))) {
                            errors.push(`${where}: row ${i} ('${srows[i].nametype}') differs`);
                            break;
                        }
                    }
                }
                log(`  ${table}: ${count} rows ${errors.some(e => e.startsWith(table + ' ')) ? 'DIFFERENT' : 'ok'}`);
            }
            const sourceMarker = await sourceAlarmMarker(source, sourceTables);
            const targetMarker = await targetAlarmMarker(client);
            if (sourceMarker !== targetMarker) {
                errors.push(`alarmmeta legacyCopied: '${sourceMarker}' in SQLite, '${targetMarker}' in PostgreSQL`);
            }
        }
        if (sourceTables.includes(SCHEDULER_TABLE)) {
            let count = 0;
            for (const prj of projects) {
                if (ids[prj.name] === undefined) {
                    continue;
                }
                const where = `${SCHEDULER_TABLE} (project ${prj.name})`;
                const srows = await readSourceSchedulerRows(source, prj);
                const trows = (await client.query(`SELECT ${SCHEDULER_COLUMNS} FROM ${SCHEDULER_TABLE} WHERE project_id = $1 ORDER BY id`, [ids[prj.name]])).rows;
                count += trows.length;
                if (srows.length !== trows.length) {
                    errors.push(`${where}: ${srows.length} rows in SQLite, ${trows.length} in PostgreSQL`);
                    continue;
                }
                for (let i = 0; i < srows.length; i++) {
                    if (JSON.stringify(schedulerRowValues(srows[i])) !== JSON.stringify(schedulerRowValues(trows[i]))) {
                        errors.push(`${where}: row ${i} ('${srows[i].id}') differs`);
                        break;
                    }
                }
            }
            log(`  ${SCHEDULER_TABLE}: ${count} rows ${errors.some(e => e.startsWith(SCHEDULER_TABLE + ' ')) ? 'DIFFERENT' : 'ok'}`);
        }
        const sourceSchedMarker = await sourceSchedulerMarker(source, sourceTables);
        const targetSchedMarker = await targetSchedulerMarker(client);
        if (sourceSchedMarker !== null && sourceSchedMarker !== targetSchedMarker) {
            errors.push(`storemeta ${SCHEDULER_COPIED_MARKER}: '${sourceSchedMarker}' in SQLite, '${targetSchedMarker}' in PostgreSQL`);
        }
    } finally {
        client.release();
    }
    return errors;
}

function summary(counts) {
    const parts = TABLES.concat(ALARM_TABLES).filter(table => counts[table]).map(table => `${counts[table]} ${table}`);
    return parts.length ? parts.join(', ') : 'no rows';
}

async function main(argv) {
    const args = nopt(knownOpts, shortHands, argv, 2);
    if (args.help) {
        log(usage());
        return 0;
    }
    if (args.from !== 'sqlite' || args.to !== 'postgres') {
        throw new UsageError(`only --from sqlite --to postgres is supported\n\n${usage()}`);
    }
    const sqlitePath = args['sqlite-path'] || path.resolve(__dirname, '..', '_appdata', 'project.fuxap.db');
    if (!fs.existsSync(sqlitePath)) {
        throw new UsageError(`SQLite file '${sqlitePath}' not found (--sqlite-path)`);
    }
    const settings = getTargetSettings(args);

    const source = await openSqlite(sqlitePath);
    let target;
    try {
        target = await openTarget(settings);
        log(`Source: SQLite ${sqlitePath} (read-only)`);
        log(`Target: PostgreSQL ${target.where}`);
        if (!args['verify-only']) {
            log('Migrating...');
            const counts = await migrate(source, target, args.force);
            log(`Migrated ${summary(counts)}.`);
        }
        if (args.verify || args['verify-only']) {
            log('Verifying...');
            const errors = await verify(source, target);
            if (errors.length) {
                errors.forEach(err => log(`  ERROR ${err}`));
                throw new Error(`verify failed: ${errors.length} differences`);
            }
            log('Verify ok: the PostgreSQL tables are identical to the SQLite ones.');
        }
        return 0;
    } finally {
        await closeSqlite(source);
        if (target) {
            await target.pool.end().catch(() => {});
        }
    }
}

if (require.main === module) {
    main(process.argv).then(code => {
        process.exitCode = code;
    }).catch(err => {
        process.stderr.write(`migrate-storage failed: ${err.message}\n`);
        if (!(err instanceof UsageError)) {
            process.stderr.write('Nothing was written to PostgreSQL (transaction rolled back), the SQLite file is unchanged.\n');
        }
        process.exitCode = err instanceof UsageError ? EXIT_REFUSED : EXIT_FAILED;
    });
}

module.exports = { main: main, UsageError: UsageError };
