/**
 *  Project storage backend: SQLite (default), single store <workDir>/project.fuxap.db
 *  containing ALL projects. Each project is a row in the `projects` table and every
 *  scoped table has a `project_id` column. settings.storage.project selects the active
 *  project by name ('' = default project).
 *  Table: 'projects', 'general', 'views', 'devices', 'devicesSecurity', 'texts',
 *  'alarms', 'recipes', 'notifications', 'scripts', 'reports', 'locations', 'arMarkers'
 *  Contract: ../interface.md
 */

'use strict';

const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');
const path = require('path');
var sqlite3 = require('sqlite3').verbose();
const { TableType, ScopedTables, ClearableTables, AlarmTableType, SCHEDULER_COPIED_MARKER } = require('../tables');
const projectName = require('../project-name');
const visibilityRules = require('../../visibility-rules');
const pluginEntries = require('../plugin-entries');

const MIGRATION_FILE = path.join(__dirname, 'migrate-to-single-store.sql');

var settings        // Application settings
var logger;         // Application logger
var db_prj;         // Database of project
var projectId = 0;  // active project id (0 = none / not initialized)

function _runNow(sql, params = []) {
    return new Promise((resolve, reject) => {
        db_prj.run(sql, params, function (err) {
            if (err) {
                reject(err);
            } else {
                resolve(this);
            }
        });
    });
}

/**
 * SQLite has one transaction per connection, and the alarm writes (periodic, spec 007) share
 * db_prj with the project saves. Transactions run one after the other: without the queue a
 * second BEGIN fails and its ROLLBACK undoes the transaction already open. A statement outside
 * a transaction waits in the same queue, otherwise it would join the open transaction (and be
 * rolled back with it) or fail (VACUUM INTO inside a transaction). Statements of the running
 * transaction's own work are recognized by txContext and run at once.
 */
var txQueue = Promise.resolve();
const txContext = new AsyncLocalStorage();

function _queued(work) {
    const task = txQueue.then(work);
    txQueue = task.then(() => undefined, () => undefined);
    return task;
}

function _run(sql, params = []) {
    if (txContext.getStore()) {
        return _runNow(sql, params);
    }
    return _queued(() => _runNow(sql, params));
}

function _transaction(work) {
    return _queued(() => txContext.run(true, async () => {
        await _runNow('BEGIN TRANSACTION');
        try {
            const result = await work();
            await _runNow('COMMIT');
            return result;
        } catch (err) {
            try { await _runNow('ROLLBACK'); } catch (_) {}
            throw err;
        }
    }));
}

function _all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db_prj.all(sql, params, function (err, rows) {
            if (err) {
                reject(err);
            } else {
                resolve(rows);
            }
        });
    });
}

function _get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db_prj.get(sql, params, function (err, row) {
            if (err) {
                reject(err);
            } else {
                resolve(row);
            }
        });
    });
}

function _ensureValidTable(table) {
    const tables = Object.values(TableType);
    if (!tables.includes(table)) {
        throw new Error(`invalid table '${table}'`);
    }
    return table;
}

/**
 * Project id of the active project (settings.storage.project), resolving 'default' to the
 * default project row. Resolves the id, creating the default project if it does not exist.
 * @param {*} _settings
 */
async function _resolveProjectId(_settings) {
    const name = projectName.getProjectName(_settings); // '' for default
    const row = await _get('SELECT id FROM projects WHERE name = ?', [name || projectName.DEFAULT_PROJECT]);
    if (row) {
        return row.id;
    }
    // create the project (default or named)
    const title = name || projectName.DEFAULT_PROJECT;
    const result = await _run('INSERT INTO projects (name, title) VALUES(?, ?)', [title, title]);
    return result.lastID;
}

/**
 * Init and bind the database resource
 * @param {*} _settings
 * @param {*} _log
 */
function init(_settings, _log) {
    visibilityWarned.clear();
    settings = _settings;
    logger = _log;
    return _bind();
}

/**
 * Bind the database resource: create tables (with project_id on every scoped table),
 * ensure the default project exists, select the active project.
 */
function _bind() {
    return new Promise(function (resolve, reject) {
        var dbfile = _dbFile(settings);
        var dbfileExist = fs.existsSync(dbfile);
        db_prj = new sqlite3.Database(dbfile, function (err) {
            if (err) {
                logger.error(`prjstorage.bind failed! ${err}`);
                reject();
            } else {
                logger.info(`prjstorage.connected-to ${dbfile} database`, true);
            }
        });
        // Check the schema BEFORE creating any table: an old database has the project
        // tables but no `projects` table and must be migrated with the SQL script.
        _detectAndMigrate().then(() => new Promise((res, rej) => {
            db_prj.serialize(function () {
                db_prj.run("CREATE TABLE if not exists projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, title TEXT, permission TEXT)");
                var sql = "";
                sql += "CREATE TABLE if not exists general (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists views (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists devices (name TEXT, project_id INTEGER NOT NULL, value TEXT, connection TEXT, cntid TEXT, cntpwd TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists devicesSecurity (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists texts (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists alarms (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists recipes (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists notifications (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists scripts (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists reports (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists locations (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                sql += "CREATE TABLE if not exists arMarkers (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
                // alarm state/history (spec 007): operational rows, not key/value sections
                sql += "CREATE TABLE if not exists alarmstate (nametype TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), type TEXT, status TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, PRIMARY KEY (nametype, project_id));\n";
                sql += "CREATE TABLE if not exists alarmchronicle (sn INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id), nametype TEXT, type TEXT, status TEXT, text TEXT, grp TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, userack TEXT, value TEXT);\n";
                sql += "CREATE TABLE if not exists alarmmeta (name TEXT PRIMARY KEY, value TEXT);\n";
                // plugin list of the store (spec 018): store-wide, outside TableType
                sql += "CREATE TABLE if not exists plugins (name TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT, updated TEXT);\n";
                sql += "CREATE TABLE if not exists storemeta (name TEXT PRIMARY KEY, value TEXT);\n";
                // scheduler state (spec 021, ADR-009): one row per scheduler and project
                sql += "CREATE TABLE if not exists schedulerstate (id TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), data TEXT, last_run TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY (project_id, id));\n";
                sql += "CREATE INDEX if not exists idx_alarmstate_project_id ON alarmstate(project_id);\n";
                sql += "CREATE INDEX if not exists idx_alarmchronicle_project_ontime ON alarmchronicle(project_id, ontime);\n";
                sql += "CREATE INDEX if not exists idx_alarmchronicle_project_nametype_ontime ON alarmchronicle(project_id, nametype, ontime);\n";
                db_prj.exec(sql, function (err) { err ? rej(err) : res(); });
            });
        })).then(() => {
            return _ensureProjectPermissionColumn();
        }).then(() => {
            return _ensureDefaultProject();
        }).then(() => {
            return _resolveProjectId(settings);
        }).then(pid => {
            projectId = pid;
            resolve(dbfileExist);
        }).catch(err => {
            logger.error(`prjstorage.bind failed! ${err}`);
            reject();
        });
    });
}

async function _tableExists(name) {
    const row = await _get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [name]);
    return !!row;
}

/**
 * Startup schema check: if a database exists in the OLD format (project tables but no
 * `projects` table), apply the SQL migration file. A brand-new database is left to the
 * normal CREATE TABLE IF NOT EXISTS statements in _bind; an already migrated database
 * needs no work.
 */
async function _detectAndMigrate() {
    const hasProjects = await _tableExists('projects');
    const hasGeneral = await _tableExists('general');
    if (!hasProjects && hasGeneral) {
        logger.info('prjstorage: old database schema detected, applying single-store migration', true);
        const migration = fs.readFileSync(MIGRATION_FILE, 'utf8');
        await new Promise((resolve, reject) => {
            db_prj.exec(migration, err => err ? reject(err) : resolve());
        });
        logger.info('prjstorage: database schema migrated to single-store', true);
    }
}

/**
 * Ensure the default project row exists, return its id.
 */
async function _ensureProjectPermissionColumn() {
    const row = await _get("SELECT name FROM pragma_table_info('projects') WHERE name = 'permission'");
    if (!row) {
        await _run('ALTER TABLE projects ADD COLUMN permission TEXT');
    }
}

async function _ensureDefaultProject() {
    const row = await _get("SELECT id FROM projects WHERE name = ?", [projectName.DEFAULT_PROJECT]);
    if (row) {
        return row.id;
    }
    const result = await _run('INSERT INTO projects (name, title) VALUES(?, ?)', [projectName.DEFAULT_PROJECT, projectName.DEFAULT_PROJECT]);
    return result.lastID;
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
    const row = await _get('SELECT permission FROM projects WHERE name = ?', [name || projectName.DEFAULT_PROJECT]);
    if (!row || !row.permission) {
        return null;
    }
    try {
        return JSON.parse(row.permission);
    } catch (_) {
        return null;
    }
}

async function setProjectPermission(name, permission) {
    const value = permission ? JSON.stringify(permission) : null;
    await _run('UPDATE projects SET permission = ? WHERE name = ?', [value, name || projectName.DEFAULT_PROJECT]);
}

/**
 * Numeric id of a project by name ('' / 'default' -> default project). Resolves null if unknown.
 */
async function getProjectId(name) {
    const row = await _get('SELECT id FROM projects WHERE name = ?', [name || projectName.DEFAULT_PROJECT]);
    return row ? row.id : null;
}

/**
 * Clear all scoped rows of one project (except devicesSecurity), used by setProject(pid).
 */
async function clearProject(pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    // sqlite3's run() executes only the first statement of a multi-statement string:
    // issue one DELETE per table (parameterized).
    for (const table of ClearableTables) {
        await _run(`DELETE FROM ${table} WHERE project_id = ?`, [targetPid]);
    }
}

/**
 * Insert the list of values in database tables, if exist replace the value of name(key)
 * All in one transaction, for the active project
 * @param {*} sections
 */
function setSections(sections, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return _transaction(async () => {
        for (var i = 0; i < sections.length; i++) {
            var table = _ensureValidTable(sections[i].table);
            var value = JSON.stringify(sections[i].value);
            await _run(`INSERT OR REPLACE INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                [sections[i].name, targetPid, value]);
        }
    }).catch(err => {
        logger.error(`prjstorage.set failed! ${err}`);
        throw undefined;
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
            _run(`INSERT OR REPLACE INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                [section.name, targetPid, value]).then(function () {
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
 * Return all values of table with this name for the active project
 * If name is null return all values in table for the active project
 * @param {*} table
 * @param {*} name
 */
function getSection(table, name, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return new Promise(function (resolve, reject) {
        try {
            var safeTable = _ensureValidTable(table);
            var sql = `SELECT name, value FROM ${safeTable} WHERE project_id = ?`;
            var params = [targetPid];
            if (name) {
                sql += " AND name = ?";
                params.push(name);
            }
            _all(sql, params).then(resolve).catch(reject);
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
            _run(`DELETE FROM ${table} WHERE name = ? AND project_id = ?`, [section.name, targetPid]).then(function () {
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
    visibilityWarned.clear();
    if (db_prj) {
        db_prj.close();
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
        data[table] = await _all(`SELECT name, project_id, value FROM ${table} ORDER BY project_id, rowid`);
    }
    return data;
}

/**
 * Replace all the tables (including devicesSecurity) with the exported data, in one transaction.
 * The exported rows include project_id, so data for all projects is replaced.
 * If the tables are not empty and options.backup, first copies the database.
 * Resolve { backup: file | null, rows: count }
 * @param {*} data exportTables() of a backend
 * @param {*} options { backup: true }
 */
async function importTables(data, options = {}) {
    let existing = 0;
    for (const table of Object.values(TableType)) {
        existing += (await _all(`SELECT count(*) AS count FROM ${table}`))[0].count;
    }
    let backup = null;
    if (existing && options.backup) {
        backup = _dbFile(settings).replace(/\.db$/, `.backup-${_timestamp()}.db`);
        await _run('VACUUM INTO ?', [backup]);
    }
    let rows = 0;
    await _transaction(async () => {
        for (const table of Object.values(TableType)) {
            await _run(`DELETE FROM ${table}`);
            for (const row of (data[table] || [])) {
                await _run(`INSERT INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                    [row.name, row.project_id, row.value]);
                rows++;
            }
        }
    });
    return { backup: backup, rows: rows };
}

/**
 * Export the active project's tables: { table: [{ name, value }] } in read order.
 * Used to copy a project to another project within the same store.
 */
async function exportProject() {
    const data = {};
    for (const table of Object.values(TableType)) {
        data[table] = await _all(`SELECT name, value FROM ${table} WHERE project_id = ? ORDER BY rowid`, [projectId]);
    }
    return data;
}

/**
 * Import data into the active project, replacing all its rows.
 * Used to copy a project from another project within the same store.
 * @param {*} data exportProject() result
 */
async function importProject(data) {
    await _transaction(async () => {
        for (const table of Object.values(TableType)) {
            await _run(`DELETE FROM ${table} WHERE project_id = ?`, [projectId]);
            for (const row of (data[table] || [])) {
                await _run(`INSERT INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                    [row.name, projectId, row.value]);
            }
        }
    });
}

function _timestamp() {
    return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/**
 * Description of the store (for the logs and the storage marker)
 */
function describe(_settings) {
    return { type: 'sqlite', file: _dbFile(_settings || settings), project: projectName.getProjectName(_settings || settings) || projectName.DEFAULT_PROJECT };
}

function _dbFile(_settings) {
    const s = _settings || settings;
    const storage = s && s.storage || {};
    if (storage.sqlite && storage.sqlite.file) {
        const file = storage.sqlite.file;
        return path.isAbsolute(file) ? file : path.join(s.workDir, file);
    }
    // single store: always project.fuxap.db (all projects live here)
    return path.join(s.workDir, projectName.SQLITE_STORE_FILE);
}

/**
 * Read the display title (general.projectName) from a SQLite project file.
 * Resolves null when the file cannot be opened or has no projectName.
 * @param {string} dbFile path to the SQLite project file
 */
async function _readProjectTitle(dbFile) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbFile, sqlite3.OPEN_READONLY, err => {
            if (err) { reject(err); return; }
            db.get("SELECT value FROM general WHERE name = ? AND project_id = ?", ['projectName', projectId], (err, row) => {
                db.close();
                if (err) { reject(err); return; }
                if (!row) { resolve(null); return; }
                try {
                    const val = JSON.parse(row.value);
                    resolve(typeof val === 'string' && val ? val : null);
                } catch (_) { resolve(null); }
            });
        });
    });
}

/**
 * Projects of this storage: [{ name, store, title? }], read from the projects table.
 * @param {*} _settings application settings (workDir)
 */
async function listProjects(_settings) {
    const s = _settings || settings;
    const workDir = s.workDir;
    const store = path.join(workDir, projectName.SQLITE_STORE_FILE);
    const rows = await _all('SELECT name, title FROM projects ORDER BY name = ? DESC, name', [projectName.DEFAULT_PROJECT]);
    const activeName = projectName.getProjectName(s) || projectName.DEFAULT_PROJECT;
    const projects = rows.map(row => ({
        name: row.name === projectName.DEFAULT_PROJECT ? '' : row.name,
        title: row.title || row.name,
        store: store,
        active: row.name === activeName
    }));
    // Try to read the display title from general.projectName for each project
    for (const prj of projects) {
        try {
            const pid = await _get('SELECT id FROM projects WHERE name = ?', [prj.name === '' ? projectName.DEFAULT_PROJECT : prj.name]);
            if (pid) {
                const oldPid = projectId;
                projectId = pid.id;
                const title = await _readProjectTitle(store);
                projectId = oldPid;
                if (title) prj.title = title;
            }
        } catch (_) { /* fall back to name */ }
    }
    return projects;
}

/**
 * Rename a project (and optionally change its title). The default project cannot be renamed.
 * Resolve { ok: true }. Reject if the new name is invalid/reserved or already used.
 * @param {string} oldName public project name ('default' for the default project)
 * @param {string} newName public project name (not 'default')
 * @param {string} [title] new display title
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
    const exists = await _get('SELECT id FROM projects WHERE name = ?', [newName]);
    if (exists) {
        throw new Error(`the project '${newName}' already exists`);
    }
    const row = await _get('SELECT id FROM projects WHERE name = ?', [oldName]);
    if (!row) {
        throw new Error(`the project '${oldName}' does not exist`);
    }
    await _run('UPDATE projects SET name = ?, title = ? WHERE id = ?', [newName, title || newName, row.id]);
    return { ok: true };
}

/**
 * Delete a project and all its scoped rows. The default project cannot be deleted.
 * With options.backup, first saves the whole store to a backup file (recoverable).
 * Resolve { backup, rows }.
 * @param {string} name public project name ('default' for the default project)
 * @param {*} options { backup?: boolean }
 */
async function deleteProject(name, options = {}) {
    if (name === projectName.DEFAULT_PROJECT) {
        throw new Error('the default project cannot be deleted');
    }
    const row = await _get('SELECT id FROM projects WHERE name = ?', [name]);
    if (!row) {
        throw new Error(`the project '${name}' does not exist`);
    }
    const pid = row.id;
    let backup = null;
    if (options.backup) {
        backup = _dbFile(settings).replace(/\.db$/, `.backup-${_timestamp()}.db`);
        await _run('VACUUM INTO ?', [backup]);
    }
    let removed = 0;
    await _transaction(async () => {
        for (const table of ScopedTables) {
            const count = (await _all(`SELECT count(*) AS count FROM ${table} WHERE project_id = ?`, [pid]))[0].count;
            removed += count;
            await _run(`DELETE FROM ${table} WHERE project_id = ?`, [pid]);
        }
        // alarm state/history of the project (not counted in rows: those are key/value only)
        await _run('DELETE FROM alarmstate WHERE project_id = ?', [pid]);
        await _run('DELETE FROM alarmchronicle WHERE project_id = ?', [pid]);
        await _run('DELETE FROM schedulerstate WHERE project_id = ?', [pid]);
        await _run('DELETE FROM projects WHERE id = ?', [pid]);
    });
    return { backup: backup, rows: removed };
}

/**
 * Alarm state / history (spec 007). Operational rows scoped by project_id in the dedicated
 * alarmstate/alarmchronicle tables; alarmmeta holds the store-wide legacy-copy marker.
 * No fuxa_project notification (SQLite has none); rows use the legacy column names.
 */
function _alarmPid(pid) {
    return (pid === undefined || pid === null) ? projectId : pid;
}

function _alarmVal(value) {
    return value === undefined ? null : value;
}

const _alarmTx = _transaction;

const ALARM_STATE_COLUMNS = 'nametype, type, status, ontime, offtime, acktime';
const ALARM_CHRONICLE_COLUMNS = 'sn, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value';

async function getAlarmState(pid) {
    return _all(`SELECT ${ALARM_STATE_COLUMNS} FROM alarmstate WHERE project_id = ? ORDER BY nametype`, [_alarmPid(pid)]);
}

async function setAlarmRows(rows, pid) {
    const targetPid = _alarmPid(pid);
    await _alarmTx(async () => {
        for (const row of (rows || [])) {
            await _run(`INSERT INTO alarmstate (nametype, project_id, type, status, ontime, offtime, acktime) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (nametype, project_id) DO UPDATE SET type = excluded.type, status = excluded.status,
                ontime = excluded.ontime, offtime = excluded.offtime, acktime = excluded.acktime`,
                [row.nametype, targetPid, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime)]);
            const updated = await _run(`UPDATE alarmchronicle SET type = ?, status = ?, text = ?, grp = ?, offtime = ?, acktime = ?, userack = ?, value = ?
                WHERE project_id = ? AND nametype = ? AND ontime = ?`,
                [_alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.text), _alarmVal(row.grp), _alarmVal(row.offtime),
                 _alarmVal(row.acktime), _alarmVal(row.userack), _alarmVal(row.value), targetPid, row.nametype, _alarmVal(row.ontime)]);
            if (!updated.changes) {
                await _run(`INSERT INTO alarmchronicle (project_id, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [targetPid, row.nametype, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.text), _alarmVal(row.grp),
                     _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime), _alarmVal(row.userack), _alarmVal(row.value)]);
            }
            if (row.toremove) {
                await _run('DELETE FROM alarmstate WHERE nametype = ? AND project_id = ?', [row.nametype, targetPid]);
            }
        }
    });
}

async function getAlarmHistory(from, to, pid) {
    return _all(`SELECT ${ALARM_CHRONICLE_COLUMNS} FROM alarmchronicle WHERE project_id = ? AND ontime BETWEEN ? AND ? ORDER BY ontime DESC`,
        [_alarmPid(pid), from, to]);
}

async function clearAlarms(all, pid) {
    const targetPid = _alarmPid(pid);
    await _alarmTx(async () => {
        await _run('DELETE FROM alarmstate WHERE project_id = ?', [targetPid]);
        if (all) {
            await _run('DELETE FROM alarmchronicle WHERE project_id = ?', [targetPid]);
        }
    });
}

async function clearAlarmsHistoryBefore(before, pid) {
    await _run('DELETE FROM alarmchronicle WHERE project_id = ? AND ontime < ?', [_alarmPid(pid), before]);
}

async function removeAlarmState(nametype, pid) {
    await _run('DELETE FROM alarmstate WHERE nametype = ? AND project_id = ?', [nametype, _alarmPid(pid)]);
}

async function getAlarmMarker() {
    const row = await _get('SELECT value FROM alarmmeta WHERE name = ?', ['legacyCopied']);
    return row ? row.value : null;
}

async function setAlarmMarker() {
    await _run(`INSERT INTO alarmmeta (name, value) VALUES (?, ?)
        ON CONFLICT (name) DO UPDATE SET value = excluded.value`, ['legacyCopied', new Date().toISOString()]);
}

async function _insertAlarmStateRow(row, targetPid) {
    await _run(`INSERT INTO alarmstate (nametype, project_id, type, status, ontime, offtime, acktime) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.nametype, targetPid, _alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime)]);
}

async function _insertAlarmChronicleRow(row, targetPid, preserveSn) {
    const values = [_alarmVal(row.type), _alarmVal(row.status), _alarmVal(row.text), _alarmVal(row.grp),
        _alarmVal(row.ontime), _alarmVal(row.offtime), _alarmVal(row.acktime), _alarmVal(row.userack), _alarmVal(row.value)];
    if (preserveSn && row.sn !== undefined && row.sn !== null) {
        await _run(`INSERT INTO alarmchronicle (sn, project_id, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [row.sn, targetPid, row.nametype].concat(values));
    } else {
        await _run(`INSERT INTO alarmchronicle (project_id, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [targetPid, row.nametype].concat(values));
    }
}

async function importLegacyAlarms(stateRows, chronicleRows, pid) {
    const targetPid = _alarmPid(pid);
    return _alarmTx(async () => {
        const stateCount = (await _get('SELECT count(*) AS count FROM alarmstate WHERE project_id = ?', [targetPid])).count;
        const chronicleCount = (await _get('SELECT count(*) AS count FROM alarmchronicle WHERE project_id = ?', [targetPid])).count;
        if (stateCount || chronicleCount) {
            return { copied: false, state: 0, chronicle: 0 };
        }
        for (const row of (stateRows || [])) {
            await _insertAlarmStateRow(row, targetPid);
        }
        for (const row of (chronicleRows || [])) {
            await _insertAlarmChronicleRow(row, targetPid, true);
        }
        return { copied: true, state: (stateRows || []).length, chronicle: (chronicleRows || []).length };
    });
}

async function exportAlarmTables() {
    const projects = await _all('SELECT id, name FROM projects ORDER BY id');
    const state = await _all(`SELECT ${ALARM_STATE_COLUMNS}, project_id FROM alarmstate ORDER BY project_id, nametype`);
    const chronicle = await _all(`SELECT ${ALARM_CHRONICLE_COLUMNS.replace('sn, ', 'sn, project_id, ')} FROM alarmchronicle ORDER BY project_id, sn`);
    const schedulers = await _all(`SELECT ${SCHEDULER_COLUMNS}, project_id FROM schedulerstate ORDER BY project_id, id`);
    return {
        projects: projects, state: state, chronicle: chronicle, marker: await getAlarmMarker(),
        schedulers: schedulers, schedulerMarker: await getStoreMeta(SCHEDULER_COPIED_MARKER)
    };
}

async function importAlarmTables(data) {
    data = data || {};
    await _alarmTx(async () => {
        // resolve/create the target projects by name and build source-id -> target-id
        const byName = {};
        const byId = {};
        (await _all('SELECT id, name FROM projects')).forEach(row => { byName[row.name] = row.id; byId[row.id] = row.name; });
        const mapping = {};
        async function resolveProject(sourceId, name) {
            if (name) {
                if (byName[name] !== undefined) {
                    if (sourceId !== undefined && sourceId !== null) mapping[sourceId] = byName[name];
                    return byName[name];
                }
                let targetId;
                if (sourceId !== undefined && sourceId !== null && byId[sourceId] === undefined) {
                    await _run('INSERT INTO projects (id, name, title) VALUES (?, ?, ?)', [sourceId, name, name]);
                    targetId = sourceId;
                } else {
                    const result = await _run('INSERT INTO projects (name, title) VALUES (?, ?)', [name, name]);
                    targetId = result.lastID;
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
            const fallbackName = 'project_' + sourceId;
            return resolveProject(sourceId, fallbackName);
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
        await _run('DELETE FROM alarmstate');
        await _run('DELETE FROM alarmchronicle');
        for (const row of (data.state || [])) {
            const targetPid = await rowProject(row);
            if (targetPid === null || targetPid === undefined) continue;
            await _insertAlarmStateRow(row, targetPid);
        }
        for (const row of (data.chronicle || [])) {
            const targetPid = await rowProject(row);
            if (targetPid === null || targetPid === undefined) continue;
            await _insertAlarmChronicleRow(row, targetPid, true);
        }
        await _run('DELETE FROM alarmmeta');
        if (data.marker !== undefined && data.marker !== null) {
            await _run('INSERT INTO alarmmeta (name, value) VALUES (?, ?)', ['legacyCopied', data.marker]);
        }
        // scheduler state (spec 021): replaced only when the export carries it
        if (Array.isArray(data.schedulers)) {
            await _run('DELETE FROM schedulerstate');
            for (const row of data.schedulers) {
                const targetPid = await rowProject(row);
                if (targetPid === null || targetPid === undefined) continue;
                await _insertSchedulerRow(row, targetPid);
            }
        }
        if (data.schedulerMarker !== undefined && data.schedulerMarker !== null) {
            await _setStoreMeta(SCHEDULER_COPIED_MARKER, data.schedulerMarker);
        }
    });
}

async function exportAlarmProject(pid, options = {}) {
    const targetPid = _alarmPid(pid);
    const state = await _all(`SELECT ${ALARM_STATE_COLUMNS} FROM alarmstate WHERE project_id = ? ORDER BY nametype`, [targetPid]);
    const chronicle = options.history
        ? await _all(`SELECT ${ALARM_CHRONICLE_COLUMNS} FROM alarmchronicle WHERE project_id = ? ORDER BY sn`, [targetPid])
        : [];
    // the schedulers of the project, without the run guard (a copy runs its own slots)
    const schedulers = (await _all(`SELECT ${SCHEDULER_COLUMNS} FROM schedulerstate WHERE project_id = ? ORDER BY id`, [targetPid]))
        .map(row => Object.assign({}, row, { last_run: null }));
    return { state: state, chronicle: chronicle, schedulers: schedulers };
}

async function importAlarmProject(data, pid) {
    const targetPid = _alarmPid(pid);
    data = data || {};
    await _alarmTx(async () => {
        await _run('DELETE FROM alarmstate WHERE project_id = ?', [targetPid]);
        for (const row of (data.state || [])) {
            await _insertAlarmStateRow(row, targetPid);
        }
        // an array chronicle (even empty, e.g. history: false) replaces the target history;
        // a missing chronicle leaves it untouched
        if (Array.isArray(data.chronicle)) {
            await _run('DELETE FROM alarmchronicle WHERE project_id = ?', [targetPid]);
            for (const row of data.chronicle) {
                await _insertAlarmChronicleRow(row, targetPid, false);
            }
        }
        if (Array.isArray(data.schedulers)) {
            await _run('DELETE FROM schedulerstate WHERE project_id = ?', [targetPid]);
            for (const row of data.schedulers) {
                await _insertSchedulerRow(row, targetPid);
            }
        }
    });
}

/**
 * Scheduler state (spec 021, ADR-009): one row per scheduler and project. `data` and `last_run`
 * are JSON text; the methods give and take them parsed. last_run is the run guard of TASK-012
 * ({ "<eventKey>": <slot time ms> }).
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

async function _insertSchedulerRow(row, targetPid) {
    const now = new Date().toISOString();
    await _run(`INSERT INTO schedulerstate (id, project_id, data, last_run, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (project_id, id) DO NOTHING`,
        [row.id, targetPid, _alarmVal(row.data), _alarmVal(row.last_run), row.created_at || now, row.updated_at || now]);
}

async function getSchedulers(pid) {
    const rows = await _all(`SELECT ${SCHEDULER_COLUMNS} FROM schedulerstate WHERE project_id = ? ORDER BY id`, [_alarmPid(pid)]);
    return rows.map(_schedulerOf);
}

async function getScheduler(id, pid) {
    const row = await _get(`SELECT ${SCHEDULER_COLUMNS} FROM schedulerstate WHERE project_id = ? AND id = ?`, [_alarmPid(pid), id]);
    return row ? _schedulerOf(row) : null;
}

async function setScheduler(id, data, pid) {
    const now = new Date().toISOString();
    const result = await _run(`INSERT INTO schedulerstate (id, project_id, data, last_run, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)
        ON CONFLICT (project_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        [id, _alarmPid(pid), JSON.stringify(data), now, now]);
    return { changes: result.changes };
}

async function deleteScheduler(id, pid) {
    const result = await _run('DELETE FROM schedulerstate WHERE project_id = ? AND id = ?', [_alarmPid(pid), id]);
    return { changes: result.changes };
}

/**
 * Run guard of a scheduler slot (spec 021, design §5.4): true when the slot was not recorded yet in
 * last_run[key] (and records it), false when this slot or a later one already ran. A scheduler that is
 * not stored is not guarded (true).
 */
async function claimSchedulerSlot(id, key, slotMs, pid) {
    const targetPid = _alarmPid(pid);
    return _transaction(async () => {
        const row = await _get('SELECT last_run FROM schedulerstate WHERE project_id = ? AND id = ?', [targetPid, id]);
        if (!row) {
            return true;
        }
        const lastRun = _schedulerJson(row.last_run) || {};
        if (typeof lastRun[key] === 'number' && lastRun[key] >= slotMs) {
            return false;
        }
        lastRun[key] = slotMs;
        await _run('UPDATE schedulerstate SET last_run = ? WHERE project_id = ? AND id = ?', [JSON.stringify(lastRun), targetPid, id]);
        return true;
    });
}

async function getStoreMeta(name) {
    const row = await _get('SELECT value FROM storemeta WHERE name = ?', [name]);
    return row ? row.value : null;
}

async function _setStoreMeta(name, value) {
    await _run(`INSERT INTO storemeta (name, value) VALUES (?, ?)
        ON CONFLICT (name) DO UPDATE SET value = excluded.value`, [name, value]);
}

/**
 * One-time copy of the rows of scheduler.db under a project (spec 021): rows the project already
 * has are kept; the marker is written in the same transaction, so a failure copies nothing and
 * the next start tries again
 * @param {*} rows [{ id, data (JSON text) }]
 */
async function importLegacySchedulers(rows, pid) {
    const targetPid = _alarmPid(pid);
    return _transaction(async () => {
        if (await getStoreMeta(SCHEDULER_COPIED_MARKER)) {
            return { copied: false, rows: 0 };
        }
        for (const row of (rows || [])) {
            await _insertSchedulerRow({ id: row.id, data: row.data, created_at: row.created_at, updated_at: row.updated_at }, targetPid);
        }
        await _setStoreMeta(SCHEDULER_COPIED_MARKER, new Date().toISOString());
        return { copied: true, rows: (rows || []).length };
    });
}

/**
 * Element visibility (spec 008; SQLite spec 013; views spec 017). SQLite has no user-defined SQL
 * functions, so each bound name is decided on its own (ADR-003 of spec 017):
 * - the default name fuxa_element_visible (any schema) reads the table fuxa_element_visibility;
 * - any other plain name (or main.name) that is a table or view of the store is read as rule rows;
 * - an invalid name, or a table/view that can't be read, hides its elements (fail closed, logged);
 * - an unknown name (or another schema, e.g. a PostgreSQL function name) is not evaluated: its
 *   elements are listed in notEvaluated and follow the static Hide (warning once per name).
 * The rule rows are decided by runtime/project/visibility-rules (ADR-001). When no name at all
 * could be evaluated, the answer is today's { evaluated: false, visibility: {} }.
 */
const VISIBILITY_IN_CHUNK = 500;
const VISIBILITY_TIMEOUT_MS = 5000;     // as the PostgreSQL statement_timeout of a visibility function
const visibilityWarned = new Set();

/**
 * Read connection of one visibility evaluation (spec 019): the rule rows of views are read on a
 * read-only connection of their own, interrupted after VISIBILITY_TIMEOUT_MS, so a slow view
 * fails closed like on PostgreSQL and never holds up the other queries of the project store.
 * Falls back to the store connection when the store file can't be opened again.
 */
function _openVisibilityReader() {
    return new Promise((resolve) => {
        let file;
        try {
            file = _dbFile();
        } catch (err) {
            resolve(null);
            return;
        }
        if (!file || file === ':memory:' || !fs.existsSync(file)) {
            resolve(null);
            return;
        }
        const reader = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (err) => {
            resolve(err ? null : reader);
        });
    });
}

function _closeVisibilityReader(reader) {
    if (reader) {
        reader.close(() => { });
    }
}

function _visibilityAll(reader, sql, params) {
    if (!reader) {
        return _all(sql, params);
    }
    return new Promise((resolve, reject) => {
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            reader.interrupt();
        }, module.exports.visibilityTimeoutMs || VISIBILITY_TIMEOUT_MS);
        reader.all(sql, params, (err, rows) => {
            clearTimeout(timer);
            if (err) {
                reject(timedOut ? new Error(`canceled after ${module.exports.visibilityTimeoutMs || VISIBILITY_TIMEOUT_MS} ms`) : err);
            } else {
                resolve(rows);
            }
        });
    });
}

function _quoteSqliteIdentifier(name) {
    return '"' + String(name).replace(/"/g, '""') + '"';
}

function _isDefaultVisibilityFn(fn) {
    const parts = String(fn).trim().split('.')
        .map(part => part.trim().replace(/^"|"$/g, '').toLowerCase()).filter(part => part);
    return parts.length > 0 && parts[parts.length - 1] === visibilityRules.DEFAULT_FN;
}

/** Table or view of the store with the name (case ignored): its stored name, or null */
async function _visibilityRelation(name) {
    const found = await _all("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name = ? COLLATE NOCASE",
        [name]);
    return found.length ? found[0].name : null;
}

async function _readVisibilityRows(reader, relation, projectName, viewId, ids) {
    const columns = await _all('SELECT name FROM pragma_table_info(?)', [relation]);
    const hasGroups = columns.some(column => String(column.name).toLowerCase() === 'groups');
    const select = 'SELECT element_id, username, role, visible' + (hasGroups ? ', "groups"' : '')
        + ' FROM ' + _quoteSqliteIdentifier(relation);
    let rows = [];
    for (let i = 0; i < ids.length; i += VISIBILITY_IN_CHUNK) {
        const chunk = ids.slice(i, i + VISIBILITY_IN_CHUNK);
        rows = rows.concat(await _visibilityAll(reader,
            `${select} WHERE project = ? AND view_id = ? AND element_id IN (${chunk.map(() => '?').join(', ')})`,
            [projectName || '', viewId || ''].concat(chunk)));
    }
    return rows;
}

async function evalElementVisibility(bindings, identity, projectName, viewId) {
    const visibility = {};
    const notEvaluated = [];
    const DEFAULT_KEY = '\u0000default';
    const groups = new Map();
    for (const binding of (bindings || [])) {
        if (!binding || !binding.id || !binding.fn) {
            continue;
        }
        const key = _isDefaultVisibilityFn(binding.fn) ? DEFAULT_KEY : String(binding.fn).trim();
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(binding.id);
    }
    if (!groups.size) {
        return { evaluated: true, visibility: visibility };
    }
    const hide = (ids) => ids.forEach(id => { visibility[id] = false; });
    const reader = await _openVisibilityReader();
    try {
        await _evalVisibilityGroups(reader, groups, DEFAULT_KEY, identity, projectName, viewId, visibility, notEvaluated, hide);
    } finally {
        _closeVisibilityReader(reader);
    }
    if (!Object.keys(visibility).length && notEvaluated.length) {
        return { evaluated: false, visibility: {} };
    }
    const result = { evaluated: true, visibility: visibility };
    if (notEvaluated.length) {
        result.notEvaluated = notEvaluated;
    }
    return result;
}

async function _evalVisibilityGroups(reader, groups, DEFAULT_KEY, identity, projectName, viewId, visibility, notEvaluated, hide) {
    for (const [fn, ids] of groups) {
        let relation = null;
        if (fn === DEFAULT_KEY) {
            relation = await _visibilityRelation(visibilityRules.DEFAULT_TABLE);
            if (!relation) {
                if (logger) {
                    logger.error('element visibility: fuxa_element_visibility table not found in the SQLite project store, bound elements stay hidden');
                }
                hide(ids);
                continue;
            }
        } else {
            const parsed = visibilityRules.parseName(fn);
            if (!parsed) {
                if (logger) {
                    logger.error(`element visibility: invalid name '${fn}', bound elements stay hidden`);
                }
                hide(ids);
                continue;
            }
            if (!parsed.schema || parsed.schema.toLowerCase() === 'main') {
                relation = await _visibilityRelation(parsed.name);
            }
            if (!relation) {
                const warnKey = fn.toLowerCase();
                if (logger && !visibilityWarned.has(warnKey)) {
                    visibilityWarned.add(warnKey);
                    logger.warn(`element visibility: '${fn}' is neither a table nor a view of the SQLite project store, the static Hide applies`);
                }
                notEvaluated.push(...ids);
                continue;
            }
        }
        try {
            const rows = await _readVisibilityRows(reader, relation, projectName, viewId, ids);
            Object.assign(visibility, visibilityRules.decide(rows, identity, ids));
        } catch (err) {
            if (logger) {
                logger.error(`element visibility: '${fn === DEFAULT_KEY ? visibilityRules.DEFAULT_TABLE : fn}' failed, bound elements stay hidden: ${err && err.message ? err.message : err}`);
            }
            hide(ids);
        }
    }
}

/**
 * Plugin list of the project store (spec 018): store-wide tables plugins / storemeta
 */
async function getPluginList() {
    const marker = await _get('SELECT value FROM storemeta WHERE name = ?', [pluginEntries.RECORDED_MARKER]);
    const rows = await _all('SELECT name, version, value, updated FROM plugins ORDER BY name');
    return { recorded: !!marker, entries: rows.map(pluginEntries.fromRow) };
}

async function setPluginEntry(entry) {
    if (!pluginEntries.isValidEntry(entry)) {
        throw new Error('invalid plugin entry');
    }
    await _run(`INSERT INTO plugins (name, version, value, updated) VALUES (?, ?, ?, ?)
        ON CONFLICT (name) DO UPDATE SET version = excluded.version, value = excluded.value, updated = excluded.updated`,
        pluginEntries.toRow(entry));
}

async function removePluginEntry(name) {
    await _run('DELETE FROM plugins WHERE name = ?', [String(name)]);
}

async function seedPluginList(entries) {
    return _transaction(async () => {
        const marker = await _get('SELECT value FROM storemeta WHERE name = ?', [pluginEntries.RECORDED_MARKER]);
        if (marker) {
            return false;
        }
        for (const entry of (entries || []).filter(pluginEntries.isValidEntry)) {
            await _run('INSERT OR IGNORE INTO plugins (name, version, value, updated) VALUES (?, ?, ?, ?)', pluginEntries.toRow(entry));
        }
        await _run('INSERT INTO storemeta (name, value) VALUES (?, ?)', [pluginEntries.RECORDED_MARKER, new Date().toISOString()]);
        return true;
    });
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
    listProjects: listProjects,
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