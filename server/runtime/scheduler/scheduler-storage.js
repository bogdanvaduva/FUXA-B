/**
 * Scheduler configuration storage: table schedulerstate of the project store, one row per
 * scheduler and project (spec 021, ADR-009). Every method takes an optional project id; without it
 * the open project is used.
 *
 * The first start with this code copies the rows of the old local file <workDir>/scheduler.db
 * under the open project, once per store (marker 'scheduler-copied' in storemeta). The file is
 * left untouched and not read afterwards.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const prjstorage = require('../project/prjstorage');
const { SCHEDULER_COPIED_MARKER } = require('../project/storage/tables');

var settings;
var logger;
var ready = null;

const LEGACY_FILE = 'scheduler.db';

/**
 * Wait for the project store, then copy scheduler.db once. A failed copy is logged and tried
 * again at the next start; the storage works anyway.
 */
function init(_settings, _log) {
    settings = _settings;
    logger = _log;
    ready = Promise.resolve(prjstorage.whenReady()).then(() => _copyLegacyOnce());
    return ready;
}

function _readLegacy(file) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, err => {
            if (err) { reject(err); return; }
            db.all('SELECT id, data, created_at, updated_at FROM schedulers', (queryErr, rows) => {
                db.close();
                if (queryErr) { reject(queryErr); return; }
                resolve(rows || []);
            });
        });
    });
}

async function _copyLegacyOnce() {
    try {
        if (await prjstorage.getStoreMeta(SCHEDULER_COPIED_MARKER)) {
            return;
        }
        const legacyFile = path.join(settings.workDir, LEGACY_FILE);
        let rows = [];
        if (fs.existsSync(legacyFile)) {
            try {
                rows = await _readLegacy(legacyFile);
            } catch (err) {
                if (!(err && /no such table/i.test(err.message || String(err)))) {
                    throw err;
                }
                logger.warn('scheduler-storage: no schedulers table in ' + legacyFile + ', nothing to copy');
            }
        }
        const result = await prjstorage.importLegacySchedulers(rows);
        if (result && result.copied && result.rows) {
            logger.info(`scheduler-storage: ${result.rows} schedulers copied from ${legacyFile} to the project store`, true);
        }
    } catch (err) {
        logger.error('scheduler-storage: copy of scheduler.db failed: ' + (err && err.message || err));
    }
}

function _ready() {
    return ready || Promise.reject(new Error('Scheduler storage not initialized'));
}

async function getSchedulerData(schedulerId, projectId) {
    await _ready();
    const row = await prjstorage.getScheduler(schedulerId, projectId);
    return row ? row.data : null;
}

async function setSchedulerData(schedulerId, data, projectId) {
    await _ready();
    return prjstorage.setScheduler(schedulerId, data, projectId);
}

async function getAllSchedulers(projectId) {
    await _ready();
    const rows = await prjstorage.getSchedulers(projectId);
    return rows.map(row => ({ id: row.id, data: row.data }));
}

async function deleteSchedulerData(schedulerId, projectId) {
    await _ready();
    return prjstorage.deleteScheduler(schedulerId, projectId);
}

/**
 * Run guard of a scheduler slot (spec 021): true when the slot of key did not run yet (recorded now)
 */
async function claimSlot(schedulerId, key, slotMs, projectId) {
    await _ready();
    return prjstorage.claimSchedulerSlot(schedulerId, key, slotMs, projectId);
}

/**
 * The storage of one project of the store (spec 021 stage 4): the same functions bound to that project
 * @param {*} projectId
 */
function forProject(projectId) {
    return {
        projectId: projectId,
        getSchedulerData: (schedulerId) => getSchedulerData(schedulerId, projectId),
        setSchedulerData: (schedulerId, data) => setSchedulerData(schedulerId, data, projectId),
        getAllSchedulers: () => getAllSchedulers(projectId),
        deleteSchedulerData: (schedulerId) => deleteSchedulerData(schedulerId, projectId),
        claimSlot: (schedulerId, key, slotMs) => claimSlot(schedulerId, key, slotMs, projectId)
    };
}

function close() {
    ready = null;
}

module.exports = {
    init: init,
    getSchedulerData: getSchedulerData,
    setSchedulerData: setSchedulerData,
    getAllSchedulers: getAllSchedulers,
    deleteSchedulerData: deleteSchedulerData,
    claimSlot: claimSlot,
    forProject: forProject,
    close: close,
    LEGACY_FILE: LEGACY_FILE,
};
