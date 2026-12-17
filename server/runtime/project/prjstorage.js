/**
 *  Project datastore: forwards to the storage backend selected by settings.storage.type
 *  (default 'sqlite', see storage/index.js and storage/interface.md)
 *  Single store: ALL the projects in one store (SQLite project.fuxap.db, PostgreSQL settings.storage.postgres.schema),
 *  each a row of the `projects` table; every other table has a project_id column (see storage/tables.js)
 *  Table: 'general', 'views', 'devices', 'devicesSecurity', 'texts', 'alarms', 'recipes', 'notifications', 'scripts', 'reports', 'locations', 'arMarkers'
 *
 *  Switch between SQLite and PostgreSQL: the project is copied to the new storage (its previous content is
 *  backed up), live with switchTo() or at start when settings.storage.type differs from the storage of the
 *  last run (marker file <workDir>/prjstorage.json, the storage that holds the current project).
 *
 *  Several projects: settings.storage.project selects the project in use (empty = the default project);
 *  switchTo() also opens another project of the same store (see storage/project-name.js). A request can
 *  read or write another project than the one in use with its id (pid), without switching.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const storage = require('./storage');
const { TableType } = require('./storage/tables');
const projectName = require('./storage/project-name');

const MARKER_FILE = 'prjstorage.json';
const PROJECT_TITLE = 'name';    // general row with the title of the project (ProjectData.name)

var backend = storage.getStorage();     // sqlite until init selects the configured backend
var currentSettings;
var logger;
var initPromise = null;   // promise of the running/last init, for whenReady()
var changeSubscriber = null;    // onExternalChange(): project written by another FUXA on the same storage
var presenceSubscriber = null;  // onPresence(): editors of the other FUXA on the same storage

function _markerFile(settings) {
    return path.join(settings.workDir, MARKER_FILE);
}

function _readMarker(settings) {
    try {
        const file = _markerFile(settings);
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    } catch (err) {
        logger && logger.warn(`prjstorage.marker unreadable: ${err.message}`);
        return null;
    }
}

function _writeMarker(settings, _backend) {
    _listen();
    try {
        const marker = Object.assign(_backend.describe(settings), { project: projectName.getProjectName(settings) || projectName.DEFAULT_PROJECT, updated: new Date().toISOString() });
        fs.writeFileSync(_markerFile(settings), JSON.stringify(marker, null, 2));
    } catch (err) {
        logger && logger.warn(`prjstorage.marker write failed: ${err.message}`);
    }
}

function _sameStore(a, b) {
    if (!a || !b || a.type !== b.type) {
        return false;
    }
    if (a.type === 'postgres') {
        return a.host === b.host && Number(a.port) === Number(b.port) && a.database === b.database && (a.schema || '') === (b.schema || '');
    }
    // SQLite: the project file (markers of older versions without file are the default project)
    return path.basename(a.file || projectName.SQLITE_STORE_FILE) === path.basename(b.file || projectName.SQLITE_STORE_FILE);
}

/**
 * Forward the change notifications of the backend in use (PostgreSQL LISTEN), stop the others
 */
function _listen() {
    Object.values(storage.getBackends ? storage.getBackends() : {}).forEach(other => {
        if (other !== backend && other.listen) {
            other.listen(null);
        }
        if (other !== backend && other.listenPresence) {
            other.listenPresence(null);
        }
    });
    if (backend.listen) {
        backend.listen(changeSubscriber ? (change) => changeSubscriber(change) : null);
    }
    if (backend.listenPresence) {
        backend.listenPresence(presenceSubscriber ? (message, origin) => presenceSubscriber(message, origin) : null);
    }
}

/**
 * Callback({ tables, reconnected }) when another FUXA instance changes the project in the same storage
 * (PostgreSQL only, SQLite is one instance per file)
 */
function onExternalChange(callback) {
    changeSubscriber = callback || null;
    _listen();
}

/**
 * Callback(message, origin) for the presence messages of the other FUXA instances on the same storage,
 * and ({ type: 'ready' }) when they can be received (PostgreSQL only, docs/specs/003-editing-together ADR-004)
 */
function onPresence(callback) {
    presenceSubscriber = callback || null;
    _listen();
}

function _countRows(data) {
    return Object.keys(data).reduce((count, table) => count + data[table].length, 0);
}

function _describeText(description) {
    return description.type === 'postgres'
        ? `PostgreSQL ${description.user}@${description.host}:${description.port}/${description.database}${description.schema ? ' schema ' + description.schema : ''}`
        : `SQLite ${description.file}`;
}

/**
 * Settings of the storage described by the marker (the previous one), null if it cannot be opened
 * (PostgreSQL: only if settings.storage.postgres still points to it, the marker has no password)
 */
function _previousSettings(settings, marker) {
    if (marker.type === 'sqlite') {
        // single store: the marker records the project name (older markers without it are the default project)
        return Object.assign({}, settings, { storage: { type: 'sqlite', project: marker.project || '' } });
    }
    const candidate = Object.assign({}, settings, { storage: Object.assign({}, settings.storage, { type: 'postgres' }) });
    try {
        if (_sameStore(storage.getStorage(candidate).describe(candidate), marker)) {
            return candidate;
        }
    } catch (err) {
        // not valid
    }
    return null;
}

/**
 * Copy all the tables from a backend to another (target content backed up first)
 */
async function _copy(from, to) {
    const data = await from.exportTables();
    const alarmData = from.exportAlarmTables ? await from.exportAlarmTables() : null;
    const pluginEntries = await _readPluginEntries(from);
    const result = await to.importTables(data, { backup: true });
    if (alarmData && to.importAlarmTables) {
        await to.importAlarmTables(alarmData);
    }
    await _mergePluginEntries(to, pluginEntries);
    return { rows: _countRows(data), backup: result.backup };
}

/**
 * Plugin list of the store (spec 018, ADR-004): the entries of a backend, or null when it has no
 * list or it can't be read (logged)
 */
async function _readPluginEntries(source) {
    if (!source || !source.getPluginList) {
        return null;
    }
    try {
        return (await source.getPluginList()).entries;
    } catch (err) {
        logger && logger.error(`prjstorage: plugin list of the previous storage not read: ${err && err.message ? err.message : err}`);
        return null;
    }
}

/**
 * Copy of the project to another store (ADR-004): add the source's recorded plugins the target
 * doesn't list; the target's own entries keep their version. Errors are logged, never thrown.
 */
async function _mergePluginEntries(target, entries) {
    if (!entries || !entries.length || !target || !target.getPluginList || !target.setPluginEntry) {
        return 0;
    }
    try {
        const existing = new Set((await target.getPluginList()).entries.map(entry => entry.name));
        let added = 0;
        for (const entry of entries) {
            if (!existing.has(entry.name)) {
                await target.setPluginEntry(entry);
                added++;
            }
        }
        if (added && logger) {
            logger.info(`prjstorage: ${added} recorded plugin(s) of the previous storage added to the plugin list`, true);
        }
        return added;
    } catch (err) {
        logger && logger.error(`prjstorage: plugin list not copied: ${err && err.message ? err.message : err}`);
        return 0;
    }
}

/**
 * Select the backend from settings, init and bind the database resource
 * Copy the project if the storage type changed since the last run
 * Resolve true if the project store already exists
 * @param {*} _settings
 * @param {*} _log
 */
function init(_settings, _log) {
    initPromise = _doInit(_settings, _log);
    return initPromise;
}

/**
 * Promise of the running (or last) init; resolves true when init was never called.
 * Used by the alarm storage adapter: runtime.init starts project.init fire-and-forget
 * while the alarms manager starts later.
 */
function whenReady() {
    return initPromise || Promise.resolve(true);
}

async function _doInit(_settings, _log) {
    logger = _log;
    currentSettings = _settings;
    const target = storage.getStorage(_settings);
    const marker = _readMarker(_settings);
    const targetDescription = (() => { try { return target.describe(_settings); } catch (err) { return null; } })();

    if (marker && targetDescription && !_sameStore(marker, targetDescription)) {
        if (marker.type === targetDescription.type) {
            // same backend type, other server/database: nothing to copy from (one connection per backend)
            logger.warn(`prjstorage: the ${marker.type} connection changed since the last run, the project is not copied (${_describeText(marker)} -> ${_describeText(targetDescription)})`);
        } else {
            return _initWithCopy(_settings, target, marker, targetDescription);
        }
    }

    backend = target;
    const existed = await backend.init(_settings, _log);
    if (!marker && !_isSqlite(targetDescription)) {
        // first start with this marker: an existing SQLite project and an empty new storage, copy it
        const copied = await _copyLegacySqlite(_settings);
        if (copied) {
            _writeMarker(_settings, backend);
            return true;
        }
    }
    _writeMarker(_settings, backend);
    return existed;
}

function _isSqlite(description) {
    return !description || description.type === 'sqlite';
}

/**
 * Start: the storage type changed (settings edited by hand), copy from the previous storage
 * On failure keep running on the previous storage (it holds the current project)
 */
async function _initWithCopy(_settings, target, marker, targetDescription) {
    const previousSettings = _previousSettings(_settings, marker);
    if (!previousSettings) {
        logger.error(`prjstorage: the project storage changed to ${_describeText(targetDescription)} but the previous ${_describeText(marker)} is not configured any more (storage.postgres), the project is not copied`);
        backend = target;
        const existed = await backend.init(_settings, logger);
        _writeMarker(_settings, backend);
        return existed;
    }
    const previous = storage.getStorage(previousSettings);
    await previous.init(previousSettings, logger);
    try {
        await target.init(_settings, logger);
        const result = await _copy(previous, target);
        previous.close();
        backend = target;
        _writeMarker(_settings, backend);
        logger.info(`prjstorage: project copied from ${_describeText(marker)} to ${_describeText(targetDescription)}: ${result.rows} rows` +
            (result.backup ? `, previous content saved in ${result.backup}` : ''), true);
        return true;
    } catch (err) {
        try { target.close(); } catch (_) {}
        backend = previous;
        currentSettings = previousSettings;
        _listen();
        logger.error(`prjstorage: copy of the project to ${_describeText(targetDescription)} failed, FUXA keeps using ${_describeText(marker)}: ${err && err.message ? err.message : err}`);
        return true;
    }
}

/**
 * Start without marker (installation before this version) on PostgreSQL: copy project.fuxap.db if
 * it has a project and PostgreSQL is empty
 */
async function _copyLegacySqlite(_settings) {
    const sqliteSettings = Object.assign({}, _settings, { storage: { type: 'sqlite' } });
    const sqliteBackend = storage.getStorage(sqliteSettings);
    if (sqliteBackend === backend || !fs.existsSync(sqliteBackend.describe(sqliteSettings).file)) {
        return false;
    }
    if (_countRows(await backend.exportTables())) {
        return false;
    }
    try {
        await sqliteBackend.init(sqliteSettings, logger);
        const result = await _copy(sqliteBackend, backend);
        logger.info(`prjstorage: project copied from ${_describeText(sqliteBackend.describe(sqliteSettings))} to ${_describeText(backend.describe(_settings))}: ${result.rows} rows`, true);
        return result.rows > 0;
    } finally {
        sqliteBackend.close();
    }
}

/**
 * Switch the live project storage: copy the current project to the storage of _settings
 * (its content backed up first), then use it. On error the current storage is kept.
 * The caller persists the settings and reloads the project.
 * The storage of _settings can be of the same type with another project (settings.storage.project).
 * With options.use: no copy, use the project already in the storage of _settings (refused if it has none),
 * the current project stays where it is
 * With options.empty: no copy, new project in the storage of _settings (refused if it has one), with
 * the default content and general.projectName = options.title
 * Without options (and same store): copy the current project's data to the target project
 * (creating it if needed, refusing if it already has data).
 * When staying in the same store (same backend type + same connection): no connection close/reopen,
 * just re-init the backend with the new project selection.
 * Resolve { from, to, rows, backup, used }
 * @param {*} _settings application settings with the new storage block
 * @param {*} options { use: true } | { empty: true, title } | { copy: true }
 */
async function switchTo(_settings, options = {}) {
    const target = storage.getStorage(_settings);
    const from = backend.describe(currentSettings);
    const to = target.describe(_settings);
    const fromProject = projectName.getProjectName(currentSettings) || projectName.DEFAULT_PROJECT;
    const toProject = projectName.getProjectName(_settings) || projectName.DEFAULT_PROJECT;

    // same backend, same store: projects live in the single store, separated by project_id
    if (target === backend && _sameStore(from, to)) {
        if (fromProject === toProject) {
            throw new Error('the project is already active');
        }
        try {
            // export current project data BEFORE switching (in case we need to copy it)
            const currentData = await backend.exportProject();
            // alarm state only (no history) for a copy to a new project (spec 007, PRD Q1)
            const currentAlarmData = backend.exportAlarmProject ? await backend.exportAlarmProject(undefined, { history: false }) : null;
            // init resolves/creates the target project and sets the active projectId
            await target.init(_settings, logger);
            let rows = 0;
            if (options.copy || (!options.use && !options.empty)) {
                // default: copy the current project's data to the target project
                const targetHasData = await _projectHasData(target);
                if (targetHasData) {
                    throw new Error(`the project '${toProject}' already has data, use { use: true } to open it`);
                }
                await target.importProject(currentData);
                if (currentAlarmData && target.importAlarmProject) {
                    await target.importAlarmProject(currentAlarmData);
                }
                rows = _countRows(currentData);
            } else if (options.use) {
                const targetHasData = await _projectHasData(target);
                if (!targetHasData) {
                    throw new Error(`there is no project in ${_describeText(to)}, use 'Switch and copy project'`);
                }
            } else if (options.empty) {
                const targetHasData = await _projectHasData(target);
                if (targetHasData) {
                    throw new Error(`there is already a project in ${_describeText(to)}`);
                }
                await target.setDefault();
                if (options.title) {
                    await target.setSection({ table: TableType.GENERAL, name: PROJECT_TITLE, value: String(options.title) });
                }
            }
            currentSettings = _settings;
            _writeMarker(_settings, backend);
            logger.info(`prjstorage: project switched from '${fromProject}' to '${toProject}' in ${_describeText(to)}` +
                (options.copy ? ' (copied)' : rows ? ` (${rows} rows copied)` : ''), true);
            return { from: from, to: to, rows: rows, backup: null, used: !!options.use };
        } catch (err) {
            // restore the previous project on failure
            try { await target.init(currentSettings, logger); } catch (_) {}
            throw err;
        }
    }

    // same backend (one connection): read the current project before closing it, reopen it on error
    const sameBackend = target === backend;
    const data = (options.use || options.empty) ? null : await backend.exportTables();
    const alarmData = (options.use || options.empty || !backend.exportAlarmTables) ? null : await backend.exportAlarmTables();
    // the plugin list is copied with the project, read before the current store may be closed (spec 018)
    const pluginEntries = (options.use || options.empty) ? null : await _readPluginEntries(backend);
    const reopen = async () => {
        if (sameBackend) {
            try { target.close(); } catch (_) {}
            await backend.init(currentSettings, logger);
        } else {
            try { target.close(); } catch (_) {}
        }
    };
    if (sameBackend) {
        backend.close();
    }
    try {
        await target.init(_settings, logger);
    } catch (err) {
        if (sameBackend) {
            await backend.init(currentSettings, logger);
        }
        throw new Error(`cannot open ${_describeText(to)}: ${err && err.message ? err.message : 'init failed'}`);
    }
    let result;
    try {
        if (options.use) {
            const rows = _countRows(await target.exportTables());
            if (!rows) {
                throw new Error(`there is no project in ${_describeText(to)}, use 'Switch and copy project'`);
            }
            result = { rows: rows, backup: null };
        } else if (options.empty) {
            if (_countRows(await target.exportTables())) {
                throw new Error(`there is already a project in ${_describeText(to)}`);
            }
            await target.setDefault();
            if (options.title) {
                await target.setSection({ table: TableType.GENERAL, name: PROJECT_TITLE, value: String(options.title) });
            }
            result = { rows: 0, backup: null };
        } else {
            const imported = await target.importTables(data, { backup: true });
            if (alarmData && target.importAlarmTables) {
                await target.importAlarmTables(alarmData);
            }
            await _mergePluginEntries(target, pluginEntries);
            result = { rows: _countRows(data), backup: imported.backup };
        }
    } catch (err) {
        await reopen();
        throw (options.use || options.empty) ? err : new Error(`copy of the project to ${_describeText(to)} failed: ${err && err.message ? err.message : err}`);
    }
    const previous = backend;
    backend = target;
    currentSettings = _settings;
    if (!sameBackend) {
        previous.close();
    }
    _writeMarker(_settings, backend);
    logger.info(`prjstorage: project storage switched from ${_describeText(from)} to ${_describeText(to)}: ` +
        (options.use ? `project in the storage used (${result.rows} rows), the previous project stays in ${_describeText(from)}`
            : options.empty ? 'new empty project' : `${result.rows} rows`) +
        (result.backup ? `, previous content saved in ${result.backup}` : ''), true);
    return { from: from, to: to, rows: result.rows, backup: result.backup, used: !!options.use };
}

/**
 * Check whether the active project (already resolved in the backend) has any data in its tables.
 * @param {*} backend the storage backend
 */
async function _projectHasData(backend) {
    for (const table of Object.values(backend.TableType || [])) {
        try {
            const rows = await backend.getSection(table);
            if (rows && rows.length) {
                return true;
            }
        } catch (_) {}
    }
    return false;
}

/**
 * Projects of the storage type in use: [{ name, store, active }], name '' is the default project
 */
async function listProjects() {
    const active = projectName.getProjectName(currentSettings);
    const projects = backend.listProjects ? await backend.listProjects(currentSettings) : [{ name: '', store: '' }];
    return projects.map(prj => Object.assign({}, prj, { active: prj.name === active }));
}

/**
 * Access permission of a project: { groups, roles } or null (everyone).
 */
async function getProjectPermission(name) {
    return backend.getProjectPermission ? backend.getProjectPermission(name) : null;
}

async function setProjectPermission(name, permission) {
    if (!backend.setProjectPermission) {
        throw new Error('per-project permissions are not supported by this backend');
    }
    return backend.setProjectPermission(name, permission);
}

/**
 * Check the connection of a storage block without changing anything
 * Resolve { project: { views, devices } | null } (PostgreSQL: the project already in the database/schema)
 * @param {*} _settings application settings with the storage block to test
 */
async function testConnection(_settings) {
    const target = storage.getStorage(_settings);
    if (target.testConnection) {
        return (await target.testConnection(_settings)) || {};
    }
    return {};
}

/**
 * Description (without password) of the storage in use
 */
function getPluginList() {
    return backend && backend.getPluginList ? backend.getPluginList() : Promise.resolve({ recorded: true, entries: [] });
}

/** The plugin list functions of the open store, for the plugins module (spec 018) */
function pluginStore() {
    const facade = module.exports;
    return {
        getPluginList: () => facade.getPluginList(),
        setPluginEntry: (entry) => facade.setPluginEntry(entry),
        removePluginEntry: (name) => facade.removePluginEntry(name),
        seedPluginList: (entries) => facade.seedPluginList(entries)
    };
}

/** Identity of the open store (type and connection, not the project): plugins sync again when it changes */
function storeKey() {
    const current = getCurrent();
    if (!current) {
        return null;
    }
    const key = Object.assign({}, current);
    delete key.project;
    return JSON.stringify(key);
}

function getCurrent() {
    return currentSettings ? Object.assign(backend.describe(currentSettings), { project: projectName.getProjectName(currentSettings) }) : null;
}

/**
 * Rename a project. If the renamed project is the active one, update the in-use settings
 * and the marker so the new name survives a restart.
 * @param {string} oldName public project name ('default' cannot be renamed)
 * @param {string} newName new public project name
 * @param {string} [title] new display title
 */
async function renameProject(oldName, newName, title) {
    const result = await backend.renameProject(oldName, newName, title);
    const active = projectName.getProjectName(currentSettings) || projectName.DEFAULT_PROJECT;
    if (active === oldName) {
        const storage = Object.assign({}, currentSettings.storage, { project: newName });
        currentSettings = Object.assign({}, currentSettings, { storage: storage });
        _writeMarker(currentSettings, backend);
    }
    return result;
}

/**
 * Delete a project and all its rows (with backup). The default project and the active
 * project cannot be deleted.
 */
async function deleteProject(name, options) {
    return backend.deleteProject(name, options);
}

function _alarmForward(method, args) {
    return backend[method] ? backend[method].apply(backend, args)
        : Promise.reject(new Error(`alarm storage method '${method}' not supported by this backend`));
}

module.exports = {
    init: init,
    whenReady: whenReady,
    close: () => { initPromise = null; currentSettings = undefined; backend.close(); },
    getSection: (table, name, pid) => backend.getSection(table, name, pid),
    setSections: (sections, pid) => backend.setSections(sections, pid),
    setSection: (section, pid) => backend.setSection(section, pid),
    deleteSection: (section, pid) => backend.deleteSection(section, pid),
    setDefault: (pid) => backend.setDefault(pid),
    getProjectId: (name) => backend.getProjectId ? backend.getProjectId(name) : Promise.resolve(null),
    getProjectPermission: getProjectPermission,
    setProjectPermission: setProjectPermission,
    clearProject: (pid) => backend.clearProject ? backend.clearProject(pid) : Promise.reject(new Error('clearProject not supported')),
    switchTo: switchTo,
    listProjects: listProjects,
    renameProject: renameProject,
    deleteProject: deleteProject,
    PROJECT_TITLE: PROJECT_TITLE,
    testConnection: testConnection,
    getCurrent: getCurrent,
    onExternalChange: onExternalChange,
    onPresence: onPresence,
    // presence of the editors to the other servers of the store (PostgreSQL only, docs/specs/003-editing-together ADR-004)
    // the check and the write of one item across the servers of the store (PostgreSQL only, ADR-005)
    withItemLock: (pid, key, fn) => backend && backend.withItemLock ? backend.withItemLock(pid, key, fn) : fn(),
    notifyPresence: (message) => backend && backend.notifyPresence ? backend.notifyPresence(message) : Promise.resolve(false),
    // Repeater 'FUXA Project DB (PostgreSQL)': read-only query with the reader login (PostgreSQL storage only)
    // spec 028: options { params, timeoutMs } of a chart load, absent otherwise
    queryAsReader: (sql, tables, options) => backend && backend.queryAsReader ? (options ? backend.queryAsReader(sql, tables, options) : backend.queryAsReader(sql, tables))
        : Promise.reject(new Error('the project storage is not PostgreSQL')),
    TableType: TableType,
    // alarm state/history (spec 007): forwarded to the backend, scoped to a project (pid optional)
    getAlarmState: (pid) => _alarmForward('getAlarmState', [pid]),
    setAlarmRows: (rows, pid) => _alarmForward('setAlarmRows', [rows, pid]),
    getAlarmHistory: (from, to, pid) => _alarmForward('getAlarmHistory', [from, to, pid]),
    clearAlarms: (all, pid) => _alarmForward('clearAlarms', [all, pid]),
    clearAlarmsHistoryBefore: (before, pid) => _alarmForward('clearAlarmsHistoryBefore', [before, pid]),
    removeAlarmState: (nametype, pid) => _alarmForward('removeAlarmState', [nametype, pid]),
    getAlarmMarker: () => _alarmForward('getAlarmMarker', []),
    setAlarmMarker: () => _alarmForward('setAlarmMarker', []),
    importLegacyAlarms: (stateRows, chronicleRows, pid) => _alarmForward('importLegacyAlarms', [stateRows, chronicleRows, pid]),
    exportAlarmTables: () => _alarmForward('exportAlarmTables', []),
    importAlarmTables: (data) => _alarmForward('importAlarmTables', [data]),
    exportAlarmProject: (pid, options) => _alarmForward('exportAlarmProject', [pid, options]),
    importAlarmProject: (data, pid) => _alarmForward('importAlarmProject', [data, pid]),
    // scheduler state (spec 021, ADR-009): per project (pid optional = open project), copied with the alarm tables
    getSchedulers: (pid) => _alarmForward('getSchedulers', [pid]),
    getScheduler: (id, pid) => _alarmForward('getScheduler', [id, pid]),
    setScheduler: (id, data, pid) => _alarmForward('setScheduler', [id, data, pid]),
    deleteScheduler: (id, pid) => _alarmForward('deleteScheduler', [id, pid]),
    getStoreMeta: (name) => _alarmForward('getStoreMeta', [name]),
    claimSchedulerSlot: (id, key, slotMs, pid) => _alarmForward('claimSchedulerSlot', [id, key, slotMs, pid]),
    importLegacySchedulers: (rows, pid) => _alarmForward('importLegacySchedulers', [rows, pid]),
    // plugin list of the store (spec 018): store-wide, not per project
    getPluginList: getPluginList,
    setPluginEntry: (entry) => backend && backend.setPluginEntry ? backend.setPluginEntry(entry) : Promise.resolve(),
    removePluginEntry: (name) => backend && backend.removePluginEntry ? backend.removePluginEntry(name) : Promise.resolve(),
    seedPluginList: (entries) => backend && backend.seedPluginList ? backend.seedPluginList(entries) : Promise.resolve(false),
    pluginStore: pluginStore,
    storeKey: storeKey,
    // element visibility by database function (spec 008; default contract also on SQLite, spec 013)
    evalElementVisibility: (bindings, identity, projectName, viewId) =>
        backend.evalElementVisibility ? backend.evalElementVisibility(bindings, identity, projectName, viewId)
            : Promise.resolve({ evaluated: false, visibility: {} }),
};
