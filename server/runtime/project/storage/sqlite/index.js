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
const path = require('path');
var sqlite3 = require('sqlite3').verbose();
const { TableType, ScopedTables, ClearableTables } = require('../tables');
const projectName = require('../project-name');

var settings        // Application settings
var logger;         // Application logger
var db_prj;         // Database of project
var projectId = 0;  // active project id (0 = none / not initialized)

function _run(sql, params = []) {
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
        var existingProjectId = null;
        db_prj = new sqlite3.Database(dbfile, function (err) {
            if (err) {
                logger.error(`prjstorage.bind failed! ${err}`);
                reject();
            } else {
                logger.info(`prjstorage.connected-to ${dbfile} database`, true);
            }
        });
        // detect pre-single-store tables (no project_id column) to backfill later
        const checkSql = [
            "SELECT name FROM pragma_table_info('general') WHERE name = 'project_id' AS has_pid",
        ];
        db_prj.serialize(function () {
            db_prj.run("CREATE TABLE if not exists projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, title TEXT, permission TEXT)");
            // scoped tables: add project_id column if missing (backward compatibility), composite PK (name, project_id)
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
            db_prj.exec(sql, function (err) {
                if (err) {
                    logger.error(`prjstorage.bind failed! ${err}`);
                    reject();
                    return;
                }
                // backfill: if tables existed without project_id, add the column and assign all rows to the default project
                _backfillLegacy().then(() => {
                    return _ensureProjectPermissionColumn();
                }).then(() => {
                    return _ensureDefaultProject();
                }).then(pid => {
                    existingProjectId = pid;
                    return _resolveProjectId(settings);
                }).then(pid => {
                    projectId = pid;
                    resolve(dbfileExist);
                }).catch(err => {
                    logger.error(`prjstorage.bind failed! ${err}`);
                    reject();
                });
            });
        });
    });
}

/**
 * Backward compatibility: if the scoped tables were created before the single-store model
 * (no project_id column), add the column and move all existing rows to the default project.
 */
async function _backfillLegacy() {
    const row = await _get("SELECT name FROM pragma_table_info('general') WHERE name = 'project_id'");
    if (row) {
        return; // already migrated
    }
    const alterSql = ScopedTables.map(table => `ALTER TABLE ${table} ADD COLUMN project_id INTEGER NOT NULL DEFAULT 0;`).join(' ');
    await _run(alterSql);
    // drop old primary key (name only) is not supported in older SQLite; instead recreate tables.
    // Simpler: recreate each scoped table with composite PK and copy data.
    for (const table of ScopedTables) {
        await _run(`ALTER TABLE ${table} RENAME TO ${table}_legacy`);
    }
    var sql = "";
    sql += "CREATE TABLE general (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE views (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE devices (name TEXT, project_id INTEGER NOT NULL, value TEXT, connection TEXT, cntid TEXT, cntpwd TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE devicesSecurity (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE texts (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE alarms (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE recipes (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE notifications (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE scripts (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE reports (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE locations (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    sql += "CREATE TABLE arMarkers (name TEXT, project_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));\n";
    await _run(sql);
    // copy data from legacy tables, assign to default project (id = 1)
    for (const table of ScopedTables) {
        const cols = table === TableType.DEVICES ? 'name, value, connection, cntid, cntpwd' : 'name, value';
        const rows = await _all(`SELECT ${cols} FROM ${table}_legacy`);
        const defaultPid = 1;
        if (table === TableType.DEVICES) {
            for (const r of rows) {
                await _run(`INSERT INTO ${table} (name, project_id, value, connection, cntid, cntpwd) VALUES(?, ?, ?, ?, ?, ?)`,
                    [r.name, defaultPid, r.value, r.connection, r.cntid, r.cntpwd]);
            }
        } else {
            for (const r of rows) {
                await _run(`INSERT INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                    [r.name, defaultPid, r.value]);
            }
        }
        await _run(`DROP TABLE ${table}_legacy`);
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
    var sql = '';
    for (const table of ClearableTables) {
        sql += `DELETE FROM ${table} WHERE project_id = ${Number(targetPid)};\n`;
    }
    await _run(sql);
}

/**
 * Insert the list of values in database tables, if exist replace the value of name(key)
 * All in one transaction, for the active project
 * @param {*} sections
 */
function setSections(sections, pid) {
    const targetPid = (pid === undefined || pid === null) ? projectId : pid;
    return new Promise(async function (resolve, reject) {
        try {
            await _run('BEGIN TRANSACTION');
            for (var i = 0; i < sections.length; i++) {
                var table = _ensureValidTable(sections[i].table);
                var value = JSON.stringify(sections[i].value);
                await _run(`INSERT OR REPLACE INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                    [sections[i].name, targetPid, value]);
            }
            await _run('COMMIT');
            resolve();
        } catch (err) {
            try {
                await _run('ROLLBACK');
            } catch (_) {}
            logger.error(`prjstorage.set failed! ${err}`);
            reject();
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
    if (db_prj) {
        db_prj.close();
    }
    projectId = 0;
}

/**
 * Clear all table in database (all projects, except devicesSecurity)
 */
function clearAll() {
    return new Promise(function (resolve, reject) {
        // prepare query
        var sql = "";
        for (const table of ClearableTables) {
            sql += `DELETE FROM ${table};\n`;
        }
        db_prj.exec(sql, function (err) {
            if (err) {
                logger.error(`prjstorage.clear failed! ${err}`);
                reject();
            } else {
                resolve(true);
            }
        });
    });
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
    try {
        await _run('BEGIN TRANSACTION');
        for (const table of Object.values(TableType)) {
            await _run(`DELETE FROM ${table}`);
            for (const row of (data[table] || [])) {
                await _run(`INSERT INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                    [row.name, row.project_id, row.value]);
                rows++;
            }
        }
        await _run('COMMIT');
    } catch (err) {
        try {
            await _run('ROLLBACK');
        } catch (_) {}
        throw err;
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
    await _run('BEGIN TRANSACTION');
    try {
        for (const table of Object.values(TableType)) {
            await _run(`DELETE FROM ${table} WHERE project_id = ?`, [projectId]);
            for (const row of (data[table] || [])) {
                await _run(`INSERT INTO ${table} (name, project_id, value) VALUES(?, ?, ?)`,
                    [row.name, projectId, row.value]);
            }
        }
        await _run('COMMIT');
    } catch (err) {
        try {
            await _run('ROLLBACK');
        } catch (_) {}
        throw err;
    }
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
    return path.join(s.workDir, projectName.sqliteFileName(''));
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
    const store = path.join(workDir, projectName.sqliteFileName(''));
    const rows = await _all('SELECT name, title FROM projects ORDER BY name');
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
    try {
        await _run('BEGIN TRANSACTION');
        for (const table of ScopedTables) {
            const count = (await _all(`SELECT count(*) AS count FROM ${table} WHERE project_id = ?`, [pid]))[0].count;
            removed += count;
            await _run(`DELETE FROM ${table} WHERE project_id = ?`, [pid]);
        }
        await _run('DELETE FROM projects WHERE id = ?', [pid]);
        await _run('COMMIT');
    } catch (err) {
        try { await _run('ROLLBACK'); } catch (_) {}
        throw err;
    }
    return { backup: backup, rows: removed };
}

module.exports = {
    init: init,
    close: close,
    clearAll: clearAll,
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
};