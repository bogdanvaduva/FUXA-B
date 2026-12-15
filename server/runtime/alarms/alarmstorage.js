/**
 *  Alarm state/history storage (spec 007): an adapter over the project storage facade
 *  (runtime/project/prjstorage). State and history live in the projects database
 *  (alarmstate/alarmchronicle tables, per project); this module keeps the historical
 *  API and log messages, maps Alarm objects to rows, and copies the old local file
 *  alarms.fuxap.db into the project store once (the file is kept untouched).
 */

'use strict';

const fs = require('fs');
const path = require('path');
var sqlite3 = require('sqlite3').verbose();
const prjstorage = require('../project/prjstorage');

var settings;         // Application settings
var logger;           // Application logger
var ready = false;    // init completed since the last close
var closed = false;   // close() called: the next init must re-init the facade
var initSettings;     // settings snapshot of the successful init (workDir)

// Only another workDir (another application data folder) re-initialises the facade.
// A change of settings.storage (storage switch, project rename) is applied to the facade by
// the project module (prjstorage.switchTo) before the runtime restarts: closing and
// re-opening it here would drop the connection under the restarting runtime.
function _sameSettings(a, b) {
    return !!a && !!b && a.workDir === b.workDir;
}

function _describeCurrent() {
    const current = prjstorage.getCurrent();
    if (!current) {
        return 'unknown';
    }
    return current.type === 'postgres'
        ? `PostgreSQL ${current.user}@${current.host}:${current.port}/${current.database}${current.schema ? ' schema ' + current.schema : ''}`
        : `SQLite ${current.file}`;
}

/**
 * The facade may already be initialised by the runtime (project.init, fire-and-forget):
 * wait for it instead of initialising again. When this adapter was closed (test
 * lifecycle) or the facade has no store yet, initialise it with our settings.
 */
async function _ensureStore(forceInit) {
    if (ready && !forceInit) {
        await prjstorage.whenReady();
        return;
    }
    if (forceInit || !prjstorage.getCurrent()) {
        await prjstorage.init(settings, logger);
    } else {
        await prjstorage.whenReady();
    }
}

function _lowerRow(row) {
    const lowered = {};
    Object.keys(row || {}).forEach(key => { lowered[key.toLowerCase()] = row[key]; });
    return lowered;
}

function _readLegacy(file) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, err => {
            if (err) { reject(err); return; }
            db.all('SELECT * FROM alarms', (stateErr, stateRows) => {
                if (stateErr) { db.close(); reject(stateErr); return; }
                db.all('SELECT * FROM chronicle ORDER BY Sn', (chronicleErr, chronicleRows) => {
                    db.close();
                    if (chronicleErr) { reject(chronicleErr); return; }
                    resolve({
                        state: (stateRows || []).map(_lowerRow),
                        chronicle: (chronicleRows || []).map(_lowerRow)
                    });
                });
            });
        });
    });
}

/**
 * Copy alarms.fuxap.db into the project store once (marker in alarmmeta).
 * A missing file sets the marker; a file without the tables is an empty legacy
 * database; any other failure is logged and swallowed (no marker), so the next
 * start retries the copy.
 */
async function _copyLegacyOnce(legacyFile, legacyExists) {
    try {
        if (await prjstorage.getAlarmMarker()) {
            return;
        }
        if (!legacyExists) {
            await prjstorage.setAlarmMarker();
            return;
        }
        let legacy;
        try {
            legacy = await _readLegacy(legacyFile);
        } catch (err) {
            if (err && /no such table/i.test(err.message || String(err))) {
                logger.warn('alarmsstorage.legacy-copy: no alarms/chronicle table in ' + legacyFile + ', nothing to copy');
                await prjstorage.setAlarmMarker();
                return;
            }
            throw err;
        }
        const result = await prjstorage.importLegacyAlarms(legacy.state, legacy.chronicle);
        await prjstorage.setAlarmMarker();
        if (result.copied) {
            logger.info(`alarmsstorage.copied-legacy: ${result.state} alarms, ${result.chronicle} history rows from ${legacyFile}`, true);
        }
    } catch (err) {
        logger.error('alarmsstorage.failed-to-copy-legacy: ' + err);
    }
}

/**
 * Init and bind the database resource: ensure the project store, copy the legacy
 * alarms file once, then resolve whether the legacy file exists.
 * @param {*} _settings
 * @param {*} _log
 */
async function init(_settings, _log) {
    const previousSettings = initSettings;
    settings = _settings;
    logger = _log;
    try {
        let forceInit = closed;
        if (ready && previousSettings && !_sameSettings(previousSettings, settings)) {
            try { prjstorage.close(); } catch (_) {}
            ready = false;
            forceInit = true;
        }
        await _ensureStore(forceInit);
        const legacyFile = path.join(settings.workDir, 'alarms.fuxap.db');
        const legacyExists = fs.existsSync(legacyFile);
        // pathological guard: the legacy file IS the SQLite project file, there is nothing to copy
        let sameFile = false;
        try {
            const described = require('../project/storage').getStorage(settings).describe(settings);
            sameFile = described.type === 'sqlite' && described.file && path.resolve(described.file) === path.resolve(legacyFile);
        } catch (_) {}
        if (sameFile) {
            await prjstorage.setAlarmMarker();
        } else {
            await _copyLegacyOnce(legacyFile, legacyExists);
        }
        logger.info('alarmsstorage.connected-to projects database (' + _describeCurrent() + ').', true);
        ready = true;
        closed = false;
        initSettings = { workDir: settings.workDir };
        return legacyExists;
    } catch (err) {
        logger.error('alarmsstorage.failed-to-bind: ' + err);
        throw err;
    }
}

/**
 * Clear all Alarms from table (state only, or state and history when all)
 */
function clearAlarms(all, pid) {
    return prjstorage.clearAlarms(all, pid);
}

/**
 * Clear Alarms history before the given date
 */
function clearAlarmsHistory(dtlimit, pid) {
    return prjstorage.clearAlarmsHistoryBefore(dtlimit.getTime(), pid);
}

/**
 * Return the Alarms list
 */
function getAlarms(pid) {
    if (!ready && pid === undefined) {
        return Promise.reject(false);
    }
    return prjstorage.getAlarmState(pid);
}

/**
 * Return the Alarms history
 */
function getAlarmsHistory(from, to, pid) {
    if (!ready && pid === undefined) {
        return Promise.reject(false);
    }
    var start = from || 0;
    var end = (to || to === 0) ? to : Number.MAX_SAFE_INTEGER;
    return prjstorage.getAlarmHistory(start, end, pid);
}

function _normalizeValue(value) {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === 'boolean') {
        return value ? '1' : '0';
    }
    if (typeof value === 'object') {
        return JSON.stringify(value);
    }
    return value;
}

/**
 * Set alarm value in database
 */
async function setAlarms(alarms, pid) {
    if (!alarms || !alarms.length) {
        return;
    }
    try {
        const rows = alarms.map(alr => ({
            nametype: alr.getId(),
            type: alr.type,
            status: alr.status || '',
            text: alr.subproperty.text,
            grp: alr.subproperty.group || '',
            ontime: alr.ontime !== undefined && alr.ontime !== null ? alr.ontime : null,
            offtime: alr.offtime !== undefined && alr.offtime !== null ? alr.offtime : null,
            acktime: alr.acktime !== undefined && alr.acktime !== null ? alr.acktime : null,
            userack: alr.userack || '',
            value: _normalizeValue(alr.value),
            toremove: !!alr.toremove
        }));
        await prjstorage.setAlarmRows(rows, pid);
    } catch (err) {
        logger.error('alarmsstorage.failed-to-set: ' + err);
        throw undefined;
    }
}

/**
 * Remove alarm from database
 */
async function removeAlarm(alarm, pid) {
    try {
        await prjstorage.removeAlarmState(alarm.getId(), pid);
    } catch (err) {
        logger.error('alarmsstorage.failed-to-remove: ' + err);
        throw undefined;
    }
}

/**
 * Close the database (the facade; the next init re-initialises it)
 */
function close() {
    ready = false;
    closed = true;
    try { prjstorage.close(); } catch (_) {}
    return Promise.resolve();
}

/**
 * The alarm storage of one project of the store (spec 021 stage 4): the same functions, every query
 * bound to that project_id instead of the open project. init waits for the store (no legacy copy:
 * that is the open project's job); close does not close the shared store.
 * @param {*} projectId id of the project in the store
 */
function forProject(projectId) {
    if (projectId === undefined || projectId === null) {
        throw new Error('alarmstorage.forProject: a project id is required');
    }
    return {
        projectId: projectId,
        init: () => Promise.resolve(prjstorage.whenReady()).then(() => false),
        close: () => Promise.resolve(),
        getAlarms: () => getAlarms(projectId),
        getAlarmsHistory: (from, to) => getAlarmsHistory(from, to, projectId),
        setAlarms: (alarms) => setAlarms(alarms, projectId),
        clearAlarms: (all) => clearAlarms(all, projectId),
        clearAlarmsHistory: (dtlimit) => clearAlarmsHistory(dtlimit, projectId),
        removeAlarm: (alarm) => removeAlarm(alarm, projectId)
    };
}

module.exports = {
    forProject: forProject,
    init: init,
    close: close,
    getAlarms: getAlarms,
    getAlarmsHistory: getAlarmsHistory,
    setAlarms: setAlarms,
    clearAlarms: clearAlarms,
    clearAlarmsHistory: clearAlarmsHistory,
    removeAlarm: removeAlarm
};
