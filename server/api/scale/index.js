/**
 * 'api/scale': health and scaled-mode status (docs/specs/021-horizontal-scaling, design §2.2)
 *  GET /api/scale/health   admin: metrics snapshot of this server process
 *  GET /api/scale/status   admin: { enabled, node, nodes, shards, projectLeases }
 * and the scaling settings set from the editor (docs/specs/022-scaling-settings-editor, design §2):
 *  GET  /api/scale/settings    admin: saved settings (no secrets), state in use, environment, restart needed
 *  POST /api/scale/settings    admin: validate and save scale / liveValues / daqQueue in mysettings.json
 *  POST /api/scale/test-redis  admin: one PING to the given Redis, nothing saved
 */

'use strict';

const fs = require('fs');
const express = require('express');
const authJwt = require('../jwt-helper');
const scaleSettings = require('../../runtime/scale/settings');
const scaleModule = require('../../runtime/scale');

const ENV_KEYS = ['FUXA_ROLE', 'FUXA_NODE', 'FUXA_HA_NODE'];
const PING_TIMEOUT_MS = 10000;

var runtime;
var secureFnc;
var checkGroupsFnc;
var options = {};

function _admin(req, res, route) {
    const permission = checkGroupsFnc(req);
    if (res.statusCode === 403) {
        runtime.logger.error(`api get ${route}: Token Expired`);
        return false;
    }
    if (!authJwt.haveAdminPermission(permission)) {
        res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
        runtime.logger.error(`api get ${route}: Unauthorized!`);
        return false;
    }
    return true;
}

function _health() {
    return runtime.metrics ? runtime.metrics.snapshot() : {};
}

function _postAdmin(req, res, route) {
    const permission = checkGroupsFnc(req);
    if (res.statusCode === 403) {
        runtime.logger.error(`api post ${route}: Token Expired`);
        return false;
    }
    if (!authJwt.haveAdminPermission(permission)) {
        res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
        runtime.logger.error(`api post ${route}: Unauthorized!`);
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
        if (env[key]) {
            result[key] = String(env[key]);
        }
    });
    return result;
}

/**
 * GET /api/scale/settings answer (design §2)
 */
function _settingsAnswer(saved) {
    const inUse = runtime.settings || {};
    const next = scaleSettings.next(inUse, saved);
    const nextConfig = scaleModule.config(Object.assign({}, inUse, next), options.env || process.env);
    const running = runtime.scale && typeof runtime.scale.status === 'function'
        ? runtime.scale.status()
        : (() => {
            const cfg = scaleModule.config(inUse, options.env || process.env);
            return { enabled: cfg.enabled, role: cfg.role, node: cfg.node, state: cfg.enabled ? 'stopped' : 'off', reason: null };
        })();
    const changes = scaleSettings.changes(inUse, next);
    return {
        settings: {
            scale: scaleSettings.sanitizeScale(next.scale || {}),
            liveValues: next.liveValues || {},
            daqQueue: next.daqQueue || {}
        },
        running: running,
        next: { enabled: nextConfig.enabled, role: nextConfig.role, node: nextConfig.node },
        env: _env(),
        storageType: (inUse.storage && inUse.storage.type) || 'sqlite',
        restartRequired: changes.length > 0,
        changes: changes
    };
}

function _invalid(res, errors) {
    res.status(400).json({
        error: 'invalid_settings',
        message: errors.map(e => `${e.field} ${e.message}`).join('; '),
        errors: errors
    });
}

function _ping(redis) {
    const ping = options.ping || (r => require('../../runtime/scale/redis').ping(r));
    let timer;
    return Promise.race([
        Promise.resolve().then(() => ping(redis)).finally(() => clearTimeout(timer)),
        new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error(`no answer within ${PING_TIMEOUT_MS / 1000} s`)), options.pingTimeoutMs || PING_TIMEOUT_MS);
        })
    ]);
}

function _redisName(redis) {
    if (redis && Array.isArray(redis.sentinels) && redis.sentinels.length) {
        return `sentinels ${redis.sentinels.map(s => `${s.host}:${s.port}`).join(', ')} / ${redis.name || 'mymaster'}`;
    }
    return scaleSettings.urlWithoutPassword((redis && redis.url) || '');
}

module.exports = {
    /**
     * @param {*} _options tests: { ping: async (redis) => void, pingTimeoutMs, env }
     */
    init: function (_runtime, _secureFnc, _checkGroupsFnc, _options) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
        options = _options || {};
    },
    app: function () {
        const scaleApp = express();

        scaleApp.get('/api/scale/health', secureFnc, function (req, res) {
            if (_admin(req, res, 'scale health')) {
                res.json(_health());
            }
        });

        scaleApp.get('/api/scale/status', secureFnc, async function (req, res) {
            if (!_admin(req, res, 'scale status')) {
                return;
            }
            try {
                if (runtime.scale && runtime.scale.enabled && runtime.scale.clusterStatus) {
                    res.json(await runtime.scale.clusterStatus());
                } else {
                    const health = _health();
                    res.json({
                        enabled: false,
                        node: health.node,
                        nodes: [{ node: health.node, role: health.role, alive: true, health: health }],
                        shards: [],
                        projectLeases: []
                    });
                }
            } catch (err) {
                runtime.logger.error(`api get scale status: ${err && err.message || err}`);
                res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
        });

        scaleApp.get('/api/scale/settings', secureFnc, function (req, res) {
            if (!_admin(req, res, 'scale settings')) {
                return;
            }
            try {
                res.json(_settingsAnswer(_readUserSettings()));
            } catch (err) {
                runtime.logger.error(`api get scale settings: ${err && err.message || err}`);
                res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
        });

        scaleApp.post('/api/scale/settings', express.json({ limit: '1mb' }), secureFnc, function (req, res) {
            if (!_postAdmin(req, res, 'scale settings')) {
                return;
            }
            try {
                const saved = _readUserSettings();
                const inUse = runtime.settings || {};
                const base = scaleSettings.next(inUse, saved);
                const { value, errors } = scaleSettings.validate(req.body, base);
                if (errors.length) {
                    return _invalid(res, errors);
                }
                if (value.scale) {
                    const current = base.scale || {};
                    const scale = Object.assign({}, current, value.scale);
                    if (value.scale.redis) {
                        scale.redis = scaleSettings.mergeSecrets(value.scale.redis, current.redis);
                    }
                    if (value.scale.streamMaxLen) {
                        scale.streamMaxLen = Object.assign({}, current.streamMaxLen || {}, value.scale.streamMaxLen);
                    }
                    saved.scale = scale;
                }
                ['liveValues', 'daqQueue'].forEach(key => {
                    if (value[key]) {
                        saved[key] = Object.assign({}, base[key] || {}, value[key]);
                    }
                });
                fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify(saved, null, 4));
                if (value.liveValues) {
                    // read on every value by the dispatcher: applies at once (ADR-002)
                    runtime.settings.liveValues = Object.assign({}, saved.liveValues);
                }
                const answer = _settingsAnswer(saved);
                runtime.logger.info(`api post scale settings: saved${answer.restartRequired ? ', restart needed for ' + answer.changes.join(', ') : ''}`);
                res.json(answer);
            } catch (err) {
                runtime.logger.error(`api post scale settings: ${err && err.message || err}`);
                res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
        });

        scaleApp.post('/api/scale/test-redis', express.json({ limit: '1mb' }), secureFnc, async function (req, res) {
            if (!_postAdmin(req, res, 'scale test-redis')) {
                return;
            }
            const { value, errors } = scaleSettings.validate({ scale: { redis: (req.body && req.body.redis) || {} } });
            if (errors.length) {
                return _invalid(res, errors);
            }
            let redis;
            try {
                const base = scaleSettings.next(runtime.settings || {}, _readUserSettings());
                redis = scaleSettings.mergeSecrets(value.scale.redis, (base.scale || {}).redis);
            } catch (err) {
                return res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
            const started = Date.now();
            try {
                await _ping(redis);
                res.json({ ok: true, ms: Date.now() - started, redis: _redisName(redis) });
            } catch (err) {
                let message = String(err && err.message || err);
                [redis.password, redis.sentinelPassword].filter(Boolean).forEach(secret => {
                    message = message.split(secret).join('***');
                });
                res.status(502).json({ error: 'redis_unreachable', message: `${_redisName(redis)}: ${message}` });
            }
        });

        return scaleApp;
    }
};
