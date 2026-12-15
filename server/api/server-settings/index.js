/**
 * 'api/server-settings': server settings set from the editor (docs/specs/023-server-settings-editor, design §2)
 *  GET  /api/server-settings   admin: values of the next start and in use (no secret), changes waiting
 *                              for a restart, environment overrides, projects of the store
 *  POST /api/server-settings   admin: validate and save { <key>: value } in mysettings.json serverSettings
 * Nothing changes in the running server: the settings apply at the next start (ADR-002).
 */

'use strict';

const fs = require('fs');
const express = require('express');
const authJwt = require('../jwt-helper');
const serverSettings = require('../../runtime/server-settings');

const ENV_KEYS = ['FUXA_HA_ENABLED', 'FUXA_HA_NODE'];

var runtime;
var secureFnc;
var checkGroupsFnc;
var options = {};

function _admin(req, res, route) {
    const permission = checkGroupsFnc(req);
    if (res.statusCode === 403) {
        runtime.logger.error(`api ${route}: Token Expired`);
        return false;
    }
    if (!authJwt.haveAdminPermission(permission)) {
        res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
        runtime.logger.error(`api ${route}: Unauthorized!`);
        return false;
    }
    return true;
}

/**
 * The user settings file (mysettings.json), {} when missing
 */
function _readUserSettings() {
    const file = runtime.settings && runtime.settings.userSettingsFile;
    if (file && fs.existsSync(file)) {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    return {};
}

function _env() {
    const env = options.env || process.env;
    const result = {};
    ENV_KEYS.forEach(key => {
        if (env[key] !== undefined && env[key] !== '') {
            result[key] = String(env[key]);
        }
    });
    return result;
}

function _security() {
    const s = runtime.settings || {};
    return { secureEnabled: !!s.secureEnabled, enableRefreshCookieAuth: !!s.enableRefreshCookieAuth, userRole: !!s.userRole };
}

async function _projects() {
    try {
        const list = options.listProjects
            ? await options.listProjects()
            : await require('../../runtime/project/prjstorage').listProjects();
        return (list || []).map(p => (p && typeof p.name === 'string') ? p.name : '').filter((name, i, all) => all.indexOf(name) === i);
    } catch (err) {
        runtime.logger.warn(`api server-settings: cannot list the projects ${err && err.message || err}`);
        return [];
    }
}

/**
 * Answer of GET and POST (data-model §3)
 */
async function _answer(saved) {
    const inUse = runtime.settings || {};
    const nextSettings = serverSettings.next(inUse, saved);
    const changes = serverSettings.changes(inUse, nextSettings);
    return {
        settings: serverSettings.sanitize(nextSettings),
        running: serverSettings.sanitize(serverSettings.pick(inUse)),
        changes: changes,
        restartRequired: changes.length > 0,
        env: _env(),
        storageType: (inUse.storage && inUse.storage.type) || 'sqlite',
        security: _security(),
        projects: await _projects(),
        openProject: (inUse.storage && typeof inUse.storage.project === 'string') ? inUse.storage.project : ''
    };
}

function _invalid(res, errors) {
    return res.status(400).json({
        error: 'invalid_settings',
        message: errors.map(e => `${e.field}: ${e.message}`).join('; '),
        errors: errors
    });
}

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc, _options) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
        options = _options || {};
    },
    app: function () {
        const app = express();

        app.get('/api/server-settings', secureFnc, async function (req, res) {
            if (!_admin(req, res, 'get server-settings')) {
                return;
            }
            try {
                res.json(await _answer(_readUserSettings()));
            } catch (err) {
                runtime.logger.error(`api get server-settings: ${err && err.message || err}`);
                res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
        });

        app.post('/api/server-settings', express.json({ limit: '1mb' }), secureFnc, async function (req, res) {
            if (!_admin(req, res, 'post server-settings')) {
                return;
            }
            try {
                const saved = _readUserSettings();
                const current = serverSettings.next(runtime.settings || {}, saved);
                const { value, errors } = serverSettings.validate(req.body, current);
                if (value.oidc) {
                    value.oidc = serverSettings.mergeSecrets(value.oidc, current.oidc);
                    if (!errors.length) {
                        // the configuration of the next start must pass the start check (ADR-003)
                        errors.push(...serverSettings.oidcErrors(value.oidc, _security()));
                    }
                }
                if (errors.length) {
                    return _invalid(res, errors);
                }
                const section = Object.assign({}, saved[serverSettings.SECTION] || {});
                Object.keys(value).forEach(key => {
                    section[key] = value[key];
                });
                saved[serverSettings.SECTION] = section;
                fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify(saved, null, 4));
                const answer = await _answer(saved);
                runtime.logger.info(`api post server-settings: saved ${Object.keys(value).join(', ')}` +
                    (answer.restartRequired ? `, restart needed for ${answer.changes.join(', ')}` : ''));
                res.json(answer);
            } catch (err) {
                runtime.logger.error(`api post server-settings: ${err && err.message || err}`);
                res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
        });

        return app;
    }
};
