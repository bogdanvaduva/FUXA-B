/**
 * 'api/project-storage': project storage (SQLite / PostgreSQL) for the editor settings, admin only
 *  GET  /api/project-storage         storage in use and settings (without password)
 *  POST /api/project-storage/test    check a PostgreSQL connection, { ok, project: { views, devices } | null }
 *  POST /api/project-storage/reader  save the Repeater reader login (PostgreSQL)
 *  POST /api/project-storage/switch  copy the project to the other storage (its content backed up), use it,
 *                                    save storage in mysettings.json and reload the project
 *                                    with { mode: 'use' }: no copy, use the project already in the storage;
 *                                    then tells the clients of the running project to reload it
 *                                    ('project-changed' with storage: true)
 */

'use strict';

const fs = require('fs');
const express = require('express');
const authJwt = require('../jwt-helper');
const prjstorage = require('../../runtime/project/prjstorage');
const Events = require('../../runtime/events');

var runtime;
var secureFnc;
var checkGroupsFnc;
var switching = false;

const POSTGRES_FIELDS = ['host', 'port', 'database', 'user', 'password', 'ssl', 'maxPoolSize', 'schema', 'connectionTimeout'];

/**
 * Storage block from the request: type and the known PostgreSQL fields,
 * an empty password keeps the saved one (the client never receives it)
 */
function storageFromRequest(body) {
    const type = body && body.type;
    if (type !== 'sqlite' && type !== 'postgres') {
        throw new Error("type must be 'sqlite' or 'postgres'");
    }
    const current = (runtime.settings.storage && runtime.settings.storage.postgres) || {};
    const postgres = Object.assign({}, current);
    const requested = (body && body.postgres) || {};
    POSTGRES_FIELDS.forEach(field => {
        if (requested[field] !== undefined && requested[field] !== null && requested[field] !== '') {
            postgres[field] = requested[field];
        } else if (field !== 'password' && requested[field] === '') {
            delete postgres[field];
        }
    });
    if (postgres.port !== undefined) {
        postgres.port = Number(postgres.port);
    }
    if (postgres.maxPoolSize !== undefined) {
        postgres.maxPoolSize = Number(postgres.maxPoolSize);
    }
    postgres.ssl = !!(requested.ssl !== undefined ? requested.ssl : postgres.ssl);
    const storage = { type: type, postgres: postgres };
    // the project in use stays the same (SQLite project.<name>.fuxap.db <-> PostgreSQL schema fuxa_<name>)
    if (runtime.settings.storage && runtime.settings.storage.project) {
        storage.project = runtime.settings.storage.project;
    }
    return storage;
}

function publicStorage(storage) {
    const postgres = Object.assign({}, (storage && storage.postgres) || {});
    const passwordSet = !!postgres.password;
    delete postgres.password;
    if (postgres.reader) {
        // Repeater reader login (settings only): the user name without password
        postgres.reader = { user: postgres.reader.user, passwordSet: !!postgres.reader.password };
    }
    return { type: (storage && storage.type) || 'sqlite', project: (storage && storage.project) || '', postgres: Object.assign(postgres, { passwordSet: passwordSet }) };
}

/**
 * Save the storage block in mysettings.json (read at start, overrides settings.js)
 */
function persistStorage(storage) {
    const file = runtime.settings.userSettingsFile;
    if (!file) {
        return;
    }
    let mysettings = {};
    if (fs.existsSync(file)) {
        mysettings = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    mysettings.storage = storage;
    fs.writeFileSync(file, JSON.stringify(mysettings, null, 4));
}

/**
 * Switch the project storage to the storage block (another storage type or another project), save it in
 * mysettings.json and reload the project. One switch at a time (also with /api/projects).
 * Reject with { status, error, message }
 * @param {*} storage the new settings.storage
 * @param {*} options of prjstorage.switchTo ({ use } | { empty, title })
 */
async function runSwitch(storage, options) {
    if (switching) {
        throw { status: 409, error: 'switch_in_progress', message: 'A storage switch is already running' };
    }
    switching = true;
    try {
        const newSettings = Object.assign({}, runtime.settings, { storage: storage });
        const result = await prjstorage.switchTo(newSettings, options);
        runtime.settings.storage = storage;
        persistStorage(storage);
        await runtime.restart(true);
        return result;
    } catch (err) {
        if (err && err.status) {
            throw err;
        }
        throw { status: 400, error: 'switch_failed', message: err && err.message ? err.message : String(err) };
    } finally {
        switching = false;
    }
}

/**
 * bSCADA: the project now comes from another store, often with the same id, so 'project-access' alone
 * does not make the clients reload it: tell the clients of the running project
 */
function notifyStorageSwitched() {
    const live = runtime && runtime.live;
    if (!live || typeof live.emitToRunning !== 'function') {
        return;
    }
    try {
        const project = typeof live.runningProject === 'function' ? live.runningProject() : null;
        live.emitToRunning(Events.IoEventTypes.PROJECT_CHANGED, { project: project, storage: true });
    } catch (err) {
        runtime.logger.error(`api project-storage/switch: clients not told to reload: ${err && err.message ? err.message : err}`);
    }
}

function checkAdmin(req, res, name) {
    const permission = checkGroupsFnc(req);
    if (res.statusCode === 403) {
        runtime.logger.error(`api ${name}: Tocken Expired`);
        return false;
    }
    if (!authJwt.haveAdminPermission(permission)) {
        res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
        runtime.logger.error(`api ${name}: Unauthorized`);
        return false;
    }
    return true;
}

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    persistStorage: persistStorage,
    runSwitch: runSwitch,
    checkAdmin: (req, res, name) => checkAdmin(req, res, name),
    isSwitching: () => switching,
    app: function () {
        var storageApp = express();
        storageApp.use(function (req, res, next) {
            if (!runtime.project) {
                res.status(404).end();
            } else {
                next();
            }
        });

        storageApp.get('/api/project-storage', secureFnc, function (req, res) {
            if (!checkAdmin(req, res, 'get project-storage')) {
                return;
            }
            res.json({ current: prjstorage.getCurrent(), settings: publicStorage(runtime.settings.storage), switching: switching });
        });

        /**
         * Save the Repeater reader login { user, password } (empty password keeps the saved one, empty user
         * removes it): checked with a query first (refused if it can read the project tables or is superuser)
         */
        storageApp.post('/api/project-storage/reader', secureFnc, async function (req, res) {
            if (!checkAdmin(req, res, 'post project-storage/reader')) {
                return;
            }
            const storage = runtime.settings.storage || {};
            if (storage.type !== 'postgres') {
                return res.status(400).json({ error: 'invalid_request', message: 'the project storage is not PostgreSQL' });
            }
            const user = typeof req.body?.user === 'string' ? req.body.user.trim() : '';
            const password = typeof req.body?.password === 'string' ? req.body.password : '';
            const previous = storage.postgres.reader;
            let reader;
            if (user) {
                reader = Object.assign({}, previous, { user: user });
                if (password) {
                    reader.password = password;
                } else if (!previous || previous.user !== user) {
                    delete reader.password;
                }
            }
            storage.postgres.reader = reader;
            try {
                if (reader) {
                    await prjstorage.queryAsReader('SELECT 1 AS ok');
                }
                if (!reader) {
                    delete storage.postgres.reader;
                }
                persistStorage(storage);
                runtime.logger.info(`api project-storage/reader: ${reader ? `'${reader.user}' saved` : 'removed'} by ${req.userId || 'unknown'}`, true);
                res.json({ ok: true, settings: publicStorage(storage) });
            } catch (err) {
                storage.postgres.reader = previous;
                if (!previous) {
                    delete storage.postgres.reader;
                }
                res.status(400).json({ error: 'reader_failed', message: err.message });
            }
        });

        storageApp.post('/api/project-storage/test', secureFnc, async function (req, res) {
            if (!checkAdmin(req, res, 'post project-storage/test')) {
                return;
            }
            try {
                const storage = storageFromRequest(req.body);
                const result = await prjstorage.testConnection(Object.assign({}, runtime.settings, { storage: storage }));
                res.json(Object.assign({ ok: true }, result && result.project !== undefined ? { project: result.project } : {}));
            } catch (err) {
                res.status(400).json({ error: 'connection_failed', message: err.message });
            }
        });

        storageApp.post('/api/project-storage/switch', secureFnc, async function (req, res) {
            if (!checkAdmin(req, res, 'post project-storage/switch')) {
                return;
            }
            try {
                const storage = storageFromRequest(req.body);
                const result = await runSwitch(storage, { use: req.body && req.body.mode === 'use' });
                notifyStorageSwitched();
                runtime.logger.info(`api project-storage/switch: ${result.from.type} -> ${result.to.type} by ${req.userId || 'unknown'}`, true);
                res.json({ ok: true, from: result.from, to: result.to, rows: result.rows, backup: result.backup, used: result.used });
            } catch (err) {
                const message = err && err.message ? err.message : String(err);
                runtime.logger.error(`api project-storage/switch failed: ${message}`);
                res.status(err && err.status || 400).json({ error: err && err.error || 'switch_failed', message: message });
            }
        });

        return storageApp;
    }
};
