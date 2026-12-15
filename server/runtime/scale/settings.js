/**
 * Scaling settings set from the editor (docs/specs/022-scaling-settings-editor, design §1):
 * `scale`, `liveValues` and `daqQueue` saved in the server's mysettings.json, validated, read at
 * start over settings.js, and copied to the browser without secrets.
 *
 * No dependencies: loaded whatever the scaled mode (main.js, runtime/utils.js, api/scale).
 */

'use strict';

const KEYS = ['scale', 'liveValues', 'daqQueue'];
const ROLES = ['front', 'worker', 'both'];
const PREFIX = /^[A-Za-z0-9_.:-]{1,64}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

// integer ranges of data-model §2
const RANGES = {
    'scale.heartbeatMs': [250, 60000],
    'scale.commandTimeoutMs': [100, 120000],
    'scale.shardLeaseSeconds': [3, 600],
    'scale.rebalanceMinIntervalSec': [0, 86400],
    'scale.streamMaxLen.values': [1000, 10000000],
    'scale.streamMaxLen.events': [1000, 10000000],
    'scale.streamMaxLen.commands': [1000, 10000000],
    'liveValues.windowMs': [0, 5000],
    'daqQueue.maxSamples': [1000, 10000000],
    'daqQueue.flushMs': [50, 60000],
    'daqQueue.batchSize': [1, 100000]
};

function _clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function _isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The scaling keys of the user settings merged over the settings (in place): scale.redis and
 * scale.streamMaxLen field by field, the rest key by key
 * @returns settings
 */
function fromUser(settings, mysettings) {
    if (!settings || !_isObject(mysettings)) {
        return settings;
    }
    if (_isObject(mysettings.scale)) {
        const current = _isObject(settings.scale) ? settings.scale : {};
        const user = _clone(mysettings.scale);
        const merged = Object.assign({}, current, user);
        merged.redis = Object.assign({}, _isObject(current.redis) ? current.redis : {}, _isObject(user.redis) ? user.redis : {});
        merged.streamMaxLen = Object.assign({}, _isObject(current.streamMaxLen) ? current.streamMaxLen : {},
            _isObject(user.streamMaxLen) ? user.streamMaxLen : {});
        settings.scale = merged;
    }
    ['liveValues', 'daqQueue'].forEach(key => {
        if (_isObject(mysettings[key])) {
            settings[key] = Object.assign({}, _isObject(settings[key]) ? settings[key] : {}, _clone(mysettings[key]));
        }
    });
    return settings;
}

/**
 * The password written in a redis:// URL, if any
 */
function urlPassword(url) {
    const match = /^rediss?:\/\/[^:@/]*:([^@/]*)@/i.exec(String(url || ''));
    return match ? decodeURIComponent(match[1]) : '';
}

/**
 * The URL without the password written in it
 */
function urlWithoutPassword(url) {
    return String(url || '').replace(/^(rediss?:\/\/[^:@/]*):[^@/]*@/i, '$1@').replace(/^(rediss?:\/\/)@/i, '$1');
}

/**
 * Check the scaling settings sent by the editor (data-model §2)
 * @param {*} body { scale?, liveValues?, daqQueue? }
 * @param {*} saved the settings in use or saved, for the rules between fields (lease vs heartbeat)
 * @returns { value, errors: [{ field, message }] }
 */
function validate(body, saved) {
    const errors = [];
    const value = {};
    body = _isObject(body) ? body : {};
    saved = saved || {};
    const error = (field, message) => errors.push({ field, message });

    function integer(path, raw, target, key) {
        if (raw === undefined) {
            return;
        }
        const [min, max] = RANGES[path];
        const number = (typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : raw;
        if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
            error(path, `must be a whole number from ${min} to ${max}`);
            return;
        }
        target[key] = number;
    }

    function boolean(path, raw, target, key) {
        if (raw === undefined) {
            return;
        }
        if (typeof raw !== 'boolean') {
            error(path, 'must be true or false');
            return;
        }
        target[key] = raw;
    }

    if (body.scale !== undefined) {
        if (!_isObject(body.scale)) {
            error('scale', 'must be an object');
        } else {
            const scale = body.scale;
            const out = {};
            boolean('scale.enabled', scale.enabled, out, 'enabled');
            if (scale.role !== undefined) {
                if (!ROLES.includes(scale.role)) {
                    error('scale.role', `must be one of ${ROLES.join(', ')}`);
                } else {
                    out.role = scale.role;
                }
            }
            if (scale.node !== undefined) {
                const node = typeof scale.node === 'string' ? scale.node.trim() : null;
                if (node === null || node.length > 128 || CONTROL.test(node)) {
                    error('scale.node', 'must be a name of at most 128 characters');
                } else {
                    out.node = node;
                }
            }
            if (scale.redis !== undefined) {
                const redis = _validateRedis(scale.redis, error);
                if (redis) {
                    out.redis = redis;
                }
            }
            ['heartbeatMs', 'commandTimeoutMs', 'shardLeaseSeconds', 'rebalanceMinIntervalSec'].forEach(key => {
                integer('scale.' + key, scale[key], out, key);
            });
            if (scale.streamMaxLen !== undefined) {
                if (!_isObject(scale.streamMaxLen)) {
                    error('scale.streamMaxLen', 'must be an object');
                } else {
                    const lengths = {};
                    ['values', 'events', 'commands'].forEach(key => {
                        integer('scale.streamMaxLen.' + key, scale.streamMaxLen[key], lengths, key);
                    });
                    out.streamMaxLen = lengths;
                }
            }
            // the shard worker stops claiming 2 s before its lease ends and renews every heartbeat
            const savedScale = saved.scale || {};
            const lease = out.shardLeaseSeconds !== undefined ? out.shardLeaseSeconds : Number(savedScale.shardLeaseSeconds) || 15;
            const heartbeat = out.heartbeatMs !== undefined ? out.heartbeatMs : Number(savedScale.heartbeatMs) || 2000;
            if ((out.shardLeaseSeconds !== undefined || out.heartbeatMs !== undefined) && lease * 1000 < 2000 + 2 * heartbeat) {
                error('scale.shardLeaseSeconds', `must be at least ${Math.ceil((2000 + 2 * heartbeat) / 1000)} s (2 s + two heartbeats)`);
                delete out.shardLeaseSeconds;
                delete out.heartbeatMs;
            }
            value.scale = out;
        }
    }
    if (body.liveValues !== undefined) {
        if (!_isObject(body.liveValues)) {
            error('liveValues', 'must be an object');
        } else {
            const out = {};
            integer('liveValues.windowMs', body.liveValues.windowMs, out, 'windowMs');
            value.liveValues = out;
        }
    }
    if (body.daqQueue !== undefined) {
        if (!_isObject(body.daqQueue)) {
            error('daqQueue', 'must be an object');
        } else {
            const out = {};
            ['maxSamples', 'flushMs', 'batchSize'].forEach(key => integer('daqQueue.' + key, body.daqQueue[key], out, key));
            value.daqQueue = out;
        }
    }
    return { value, errors };
}

function _validateRedis(redis, error) {
    if (!_isObject(redis)) {
        error('scale.redis', 'must be an object');
        return null;
    }
    const out = {};
    let sentinels = null;
    if (redis.sentinels !== undefined && redis.sentinels !== null) {
        if (!Array.isArray(redis.sentinels) || redis.sentinels.length > 16) {
            error('scale.redis.sentinels', 'must be a list of at most 16 host and port entries');
        } else if (redis.sentinels.length) {
            const list = [];
            redis.sentinels.forEach((sentinel, index) => {
                const host = _isObject(sentinel) && typeof sentinel.host === 'string' ? sentinel.host.trim() : '';
                const port = _isObject(sentinel) ? Number(sentinel.port) : NaN;
                if (!host || host.length > 255 || /\s/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
                    error('scale.redis.sentinels', `entry ${index + 1} needs a host and a port from 1 to 65535`);
                } else {
                    list.push({ host, port });
                }
            });
            sentinels = list;
        }
        out.sentinels = sentinels && sentinels.length ? sentinels : null;
    } else if (redis.sentinels === null) {
        out.sentinels = null;
    }
    if (redis.url !== undefined) {
        const url = typeof redis.url === 'string' ? redis.url.trim() : null;
        if (url === null || (url === '' && !sentinels) || (url !== '' && !/^rediss?:\/\/[^\s/]+/i.test(url)) || url.length > 1024) {
            error('scale.redis.url', 'must be redis://host:port or rediss://host:port');
        } else if (urlPassword(url)) {
            error('scale.redis.url', 'must not contain a password: use the password field');
        } else {
            out.url = url;
        }
    }
    if (redis.name !== undefined) {
        const name = typeof redis.name === 'string' ? redis.name.trim() : null;
        if (name === null || name.length > 128 || (sentinels && !name)) {
            error('scale.redis.name', 'must be the name of the Sentinel master (at most 128 characters)');
        } else {
            out.name = name;
        }
    } else if (sentinels) {
        out.name = 'mymaster';
    }
    ['password', 'sentinelPassword'].forEach(key => {
        if (redis[key] !== undefined) {
            if (typeof redis[key] !== 'string' || redis[key].length > 512) {
                error('scale.redis.' + key, 'must be text of at most 512 characters');
            } else {
                out[key] = redis[key];
            }
        }
    });
    ['clearPassword', 'clearSentinelPassword'].forEach(key => {
        if (redis[key] === true) {
            out[key] = true;
        }
    });
    if (redis.tls !== undefined) {
        if (typeof redis.tls !== 'boolean') {
            error('scale.redis.tls', 'must be true or false');
        } else {
            out.tls = redis.tls;
        }
    }
    if (redis.prefix !== undefined) {
        if (typeof redis.prefix !== 'string' || !PREFIX.test(redis.prefix)) {
            error('scale.redis.prefix', 'must be 1 to 64 letters, digits or _ . : -');
        } else {
            out.prefix = redis.prefix;
        }
    }
    return out;
}

/**
 * The Redis settings to save: the requested ones over the saved ones, the saved passwords kept unless
 * a new one is given or clear* is set, a saved TLS options object kept when TLS stays on
 * @param {*} requested validated scale.redis (may hold password, clearPassword, sentinelPassword, clearSentinelPassword)
 * @param {*} saved the scale.redis in use or saved
 */
function mergeSecrets(requested, saved) {
    requested = requested || {};
    saved = saved || {};
    const result = Object.assign({}, _clone(saved), _clone(requested));
    delete result.clearPassword;
    delete result.clearSentinelPassword;
    const savedPassword = saved.password || urlPassword(saved.url);
    if (requested.clearPassword) {
        result.password = '';
    } else if (!requested.password) {
        result.password = savedPassword || '';
    }
    if (requested.clearSentinelPassword) {
        delete result.sentinelPassword;
    } else if (!requested.sentinelPassword) {
        if (saved.sentinelPassword) {
            result.sentinelPassword = saved.sentinelPassword;
        } else {
            delete result.sentinelPassword;
        }
    }
    if (result.url) {
        result.url = urlWithoutPassword(result.url);
    }
    if (requested.tls === true && _isObject(saved.tls)) {
        result.tls = _clone(saved.tls);
    }
    return result;
}

/**
 * The copy of settings.scale for the browser: no password, Sentinel password, URL password or TLS material
 */
function sanitizeScale(scale) {
    if (!_isObject(scale)) {
        return scale;
    }
    const copy = _clone(scale);
    if (_isObject(copy.redis)) {
        const redis = copy.redis;
        redis.passwordSet = !!(redis.password || urlPassword(redis.url));
        redis.sentinelPasswordSet = !!redis.sentinelPassword;
        delete redis.password;
        delete redis.sentinelPassword;
        if (redis.url) {
            redis.url = urlWithoutPassword(redis.url);
        }
        if (_isObject(redis.tls)) {
            redis.tls = true;
            redis.tlsOptions = true;
        } else {
            redis.tls = !!redis.tls;
        }
    }
    return copy;
}

/**
 * The scaling keys at the next start: the saved ones over those in use
 */
function next(inUse, saved) {
    const result = {};
    KEYS.forEach(key => {
        if (inUse && inUse[key] !== undefined) {
            result[key] = _clone(inUse[key]);
        }
    });
    return fromUser(result, saved || {});
}

/**
 * The settings that differ between those in use and those of the next start, as paths, except the
 * live-value window (applied at once). Secrets are compared, never returned.
 */
function changes(inUse, nextSettings) {
    const paths = [];
    function walk(a, b, path) {
        if (_isObject(a) || _isObject(b)) {
            const keys = new Set(Object.keys(_isObject(a) ? a : {}).concat(Object.keys(_isObject(b) ? b : {})));
            keys.forEach(key => walk(_isObject(a) ? a[key] : undefined, _isObject(b) ? b[key] : undefined, path ? path + '.' + key : key));
            return;
        }
        if (JSON.stringify(a === undefined ? null : a) !== JSON.stringify(b === undefined ? null : b)) {
            paths.push(path);
        }
    }
    ['scale', 'daqQueue'].forEach(key => walk((inUse || {})[key], (nextSettings || {})[key], key));
    return paths;
}

module.exports = { KEYS, ROLES, RANGES, fromUser, validate, mergeSecrets, sanitizeScale, next, changes, urlPassword, urlWithoutPassword };
