/**
 * Server settings set from the editor (docs/specs/023-server-settings-editor, design §1): saved in the
 * server's mysettings.json under `serverSettings` (ADR-001), validated, read at the next start over
 * settings.js (ADR-002), and copied to the browser without the OIDC client secret.
 *
 * No dependencies: loaded by main.js before the runtime (the OIDC start check is required lazily).
 */

'use strict';

const SECTION = 'serverSettings';
const LOG_LEVELS = ['dev', 'combined', 'common', 'short', 'tiny', 'none'];
const TOKEN_METHODS = ['client_secret_basic', 'client_secret_post'];
const CONTROL = /[\u0000-\u001f\u007f]/;
const ORIGIN = /^(\*|https?:\/\/[A-Za-z0-9.*\-[\]:]+)$/;

// the keys of each tab (data-model §2)
const GROUPS = {
    server: ['logApiLevel', 'heartbeatIntervalSec', 'allowedOrigins', 'apiRateLimitWindowMs', 'apiRateLimitMax',
        'authRateLimitWindowMs', 'authRateLimitMax', 'daqEnabled', 'daqTokenizer', 'deviceStaleReadWatchdog',
        'webcamSnapShotsCleanup', 'webcamSnapShotsRetain', 'plugins', 'nodeRedUnsafeModules', 'reportMaxRows', 'reportTimeoutSec'],
    availability: ['ha', 'runtimeProjects'],
    sso: ['oidc']
};
const KEYS = [].concat(GROUPS.server, GROUPS.availability, GROUPS.sso);

// values when neither settings.js nor the section has them (settings.default.js)
const DEFAULTS = {
    logApiLevel: 'tiny',
    heartbeatIntervalSec: 10,
    allowedOrigins: ['*'],             // main.js: no list allows every origin
    apiRateLimitWindowMs: 300000,
    apiRateLimitMax: 1000,
    authRateLimitWindowMs: 300000,
    authRateLimitMax: 100,
    daqEnabled: true,
    daqTokenizer: 24,
    deviceStaleReadWatchdog: false,
    webcamSnapShotsCleanup: false,
    webcamSnapShotsRetain: 7,
    plugins: { autoInstall: true, installTimeout: 300, registry: '', offlineDir: '' },
    nodeRedUnsafeModules: false,
    // charts fed by Repeater data (spec 028): rows and seconds per load
    reportMaxRows: 10000,
    reportTimeoutSec: 15,
    ha: { enabled: false, node: '', leaseSeconds: 15 },
    runtimeProjects: [],
    oidc: {
        enabled: false, displayName: 'SSO', issuer: '', clientId: '', clientSecret: '', redirectUri: '',
        scope: 'openid profile email', usernameClaim: 'preferred_username', fullnameClaim: 'name', groupsClaim: '',
        groupsMapping: {}, autoProvisionUsers: true, defaultRole: 'operator', linkExistingUsers: false,
        syncGroupsOnLogin: false, tokenEndpointAuthMethod: 'client_secret_basic', clockTolerance: 60, postLoginRedirect: '/'
    }
};

// integer ranges (data-model §2), the same in the client (_helpers/server-settings.ts SERVER_RANGES)
const RANGES = {
    heartbeatIntervalSec: [1, 20],
    apiRateLimitWindowMs: [1000, 86400000],
    apiRateLimitMax: [10, 1000000],
    authRateLimitWindowMs: [1000, 86400000],
    authRateLimitMax: [5, 100000],
    daqTokenizer: [0, 8760],
    webcamSnapShotsRetain: [1, 3650],
    reportMaxRows: [100, 1000000],
    reportTimeoutSec: [1, 300],
    'plugins.installTimeout': [10, 3600],
    'ha.leaseSeconds': [3, 300],
    'oidc.clockTolerance': [0, 300]
};

const OIDC_BOOLEANS = ['enabled', 'autoProvisionUsers', 'linkExistingUsers', 'syncGroupsOnLogin'];
const OIDC_TEXTS = { displayName: 64, issuer: 500, clientId: 500, redirectUri: 500, scope: 500, usernameClaim: 500,
    fullnameClaim: 500, groupsClaim: 500, postLoginRedirect: 500, clientSecret: 1000 };

function _clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function _isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The keys of the section of the user settings over the settings (in place); objects merged over the
 * current object. Top-level copies written by older editors are not read (ADR-001).
 * @returns settings
 */
function fromUser(settings, mysettings) {
    if (!settings || !_isObject(mysettings) || !_isObject(mysettings[SECTION])) {
        return settings;
    }
    const section = mysettings[SECTION];
    KEYS.forEach(key => {
        if (section[key] === undefined) {
            return;
        }
        if (_isObject(section[key])) {
            settings[key] = Object.assign({}, _isObject(settings[key]) ? settings[key] : {}, _clone(section[key]));
        } else {
            settings[key] = _clone(section[key]);
        }
    });
    return settings;
}

/**
 * The keys of the settings, the missing ones (and missing fields of objects) from DEFAULTS
 */
function pick(settings) {
    const result = {};
    settings = settings || {};
    KEYS.forEach(key => {
        const value = settings[key];
        if (_isObject(DEFAULTS[key])) {
            result[key] = Object.assign(_clone(DEFAULTS[key]), _isObject(value) ? _clone(value) : {});
        } else {
            result[key] = value === undefined || value === null ? _clone(DEFAULTS[key]) : _clone(value);
        }
    });
    return result;
}

/**
 * The keys at the next start: the saved section over those in use
 */
function next(inUse, saved) {
    return fromUser(pick(inUse), saved || {});
}

/**
 * Check the settings sent by the editor (data-model §2)
 * @param {*} body { <key>: value } (any subset of KEYS)
 * @param {*} current the values of the next start (pick/next), base of partial objects
 * @returns { value, errors: [{ field, message }] }
 */
function validate(body, current) {
    const errors = [];
    const value = {};
    body = _isObject(body) ? body : {};
    current = current || pick({});
    const error = (field, message) => errors.push({ field, message });

    function integer(path, raw) {
        const [min, max] = RANGES[path];
        const number = (typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : raw;
        if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
            error(path, `must be a whole number from ${min} to ${max}`);
            return undefined;
        }
        return number;
    }
    function boolean(path, raw) {
        if (typeof raw !== 'boolean') {
            error(path, 'must be true or false');
            return undefined;
        }
        return raw;
    }
    function text(path, raw, max) {
        if (typeof raw !== 'string' || raw.length > max || CONTROL.test(raw)) {
            error(path, `must be a text of at most ${max} characters`);
            return undefined;
        }
        return raw.trim();
    }
    function set(target, key, result) {
        if (result !== undefined) {
            target[key] = result;
        }
    }

    Object.keys(body).forEach(key => {
        if (!KEYS.includes(key)) {
            error(key, 'unknown setting');
        }
    });

    if (body.logApiLevel !== undefined) {
        if (!LOG_LEVELS.includes(body.logApiLevel)) {
            error('logApiLevel', `must be one of ${LOG_LEVELS.join(', ')}`);
        } else {
            value.logApiLevel = body.logApiLevel;
        }
    }
    ['heartbeatIntervalSec', 'apiRateLimitWindowMs', 'apiRateLimitMax', 'authRateLimitWindowMs', 'authRateLimitMax',
        'daqTokenizer', 'webcamSnapShotsRetain', 'reportMaxRows', 'reportTimeoutSec'].forEach(key => {
        if (body[key] !== undefined) {
            set(value, key, integer(key, body[key]));
        }
    });
    ['daqEnabled', 'deviceStaleReadWatchdog', 'webcamSnapShotsCleanup', 'nodeRedUnsafeModules'].forEach(key => {
        if (body[key] !== undefined) {
            set(value, key, boolean(key, body[key]));
        }
    });
    if (body.allowedOrigins !== undefined) {
        const list = body.allowedOrigins;
        if (!Array.isArray(list) || list.length > 100) {
            error('allowedOrigins', 'must be a list of at most 100 origins');
        } else {
            const out = [];
            list.forEach(item => {
                const origin = typeof item === 'string' ? item.trim() : '';
                if (!origin || origin.length > 200 || !ORIGIN.test(origin)) {
                    error('allowedOrigins', `'${String(item).slice(0, 60)}' is not an origin (* or http(s)://host[:port], * allowed in the host)`);
                } else if (!out.includes(origin)) {
                    out.push(origin);
                }
            });
            value.allowedOrigins = out;
        }
    }
    if (body.plugins !== undefined) {
        if (!_isObject(body.plugins)) {
            error('plugins', 'must be an object');
        } else {
            const p = body.plugins;
            const out = Object.assign({}, current.plugins);
            if (p.autoInstall !== undefined) set(out, 'autoInstall', boolean('plugins.autoInstall', p.autoInstall));
            if (p.installTimeout !== undefined) set(out, 'installTimeout', integer('plugins.installTimeout', p.installTimeout));
            if (p.registry !== undefined) {
                const registry = text('plugins.registry', p.registry, 500);
                if (registry && !/^https?:\/\/\S+$/i.test(registry)) {
                    error('plugins.registry', 'must be empty or an http(s):// URL');
                } else {
                    set(out, 'registry', registry);
                }
            }
            if (p.offlineDir !== undefined) set(out, 'offlineDir', text('plugins.offlineDir', p.offlineDir, 500));
            value.plugins = out;
        }
    }
    if (body.ha !== undefined) {
        if (!_isObject(body.ha)) {
            error('ha', 'must be an object');
        } else {
            const out = Object.assign({}, current.ha);
            if (body.ha.enabled !== undefined) set(out, 'enabled', boolean('ha.enabled', body.ha.enabled));
            if (body.ha.node !== undefined) set(out, 'node', text('ha.node', body.ha.node, 128));
            if (body.ha.leaseSeconds !== undefined) set(out, 'leaseSeconds', integer('ha.leaseSeconds', body.ha.leaseSeconds));
            value.ha = out;
        }
    }
    if (body.runtimeProjects !== undefined) {
        const list = body.runtimeProjects;
        if (!Array.isArray(list) || list.length > 100) {
            error('runtimeProjects', 'must be a list of at most 100 project names');
        } else {
            const out = [];
            list.forEach(item => {
                const name = typeof item === 'string' ? item.trim() : '';
                if (!name || name.length > 128 || CONTROL.test(name)) {
                    error('runtimeProjects', `'${String(item).slice(0, 60)}' is not a project name`);
                } else if (!out.includes(name)) {
                    out.push(name);
                }
            });
            value.runtimeProjects = out;
        }
    }
    if (body.oidc !== undefined) {
        if (!_isObject(body.oidc)) {
            error('oidc', 'must be an object');
        } else {
            const o = body.oidc;
            const out = {};
            Object.keys(o).forEach(key => {
                if (!(key in DEFAULTS.oidc) && key !== 'clearClientSecret') {
                    error('oidc.' + key, 'unknown setting');
                }
            });
            OIDC_BOOLEANS.concat(['clearClientSecret']).forEach(key => {
                if (o[key] !== undefined) set(out, key, boolean('oidc.' + key, o[key]));
            });
            Object.keys(OIDC_TEXTS).forEach(key => {
                if (o[key] !== undefined) set(out, key, text('oidc.' + key, o[key], OIDC_TEXTS[key]));
            });
            if (o.tokenEndpointAuthMethod !== undefined) {
                if (!TOKEN_METHODS.includes(o.tokenEndpointAuthMethod)) {
                    error('oidc.tokenEndpointAuthMethod', `must be one of ${TOKEN_METHODS.join(', ')}`);
                } else {
                    out.tokenEndpointAuthMethod = o.tokenEndpointAuthMethod;
                }
            }
            if (o.clockTolerance !== undefined) set(out, 'clockTolerance', integer('oidc.clockTolerance', o.clockTolerance));
            if (o.defaultRole !== undefined) {
                if (Number.isInteger(o.defaultRole)) {
                    out.defaultRole = o.defaultRole;
                } else {
                    set(out, 'defaultRole', text('oidc.defaultRole', o.defaultRole, 64));
                }
            }
            if (o.groupsMapping !== undefined) {
                const mapping = o.groupsMapping;
                if (!_isObject(mapping) || Object.keys(mapping).length > 200) {
                    error('oidc.groupsMapping', 'must be at most 200 lines "IdP group = bSCADA group"');
                } else {
                    const map = {};
                    Object.keys(mapping).forEach(name => {
                        const group = mapping[name];
                        const okName = name.trim() && name.length <= 128 && !CONTROL.test(name);
                        const okGroup = Number.isInteger(group) || (typeof group === 'string' && group.trim() && group.length <= 128 && !CONTROL.test(group));
                        if (!okName || !okGroup) {
                            error('oidc.groupsMapping', `'${name.slice(0, 60)}' is not a valid line "IdP group = bSCADA group"`);
                        } else {
                            map[name.trim()] = typeof group === 'string' ? group.trim() : group;
                        }
                    });
                    out.groupsMapping = map;
                }
            }
            value.oidc = out;
        }
    }
    return { value, errors };
}

/**
 * The OIDC settings to save: the requested ones over the current ones, the current client secret kept
 * unless a new one is given or clearClientSecret is set
 */
function mergeSecrets(requested, current) {
    requested = requested || {};
    current = current || {};
    const result = Object.assign({}, _clone(current), _clone(requested));
    delete result.clearClientSecret;
    if (requested.clearClientSecret) {
        result.clientSecret = '';
    } else if (!requested.clientSecret) {
        result.clientSecret = current.clientSecret || '';
    }
    if (requested.groupsMapping !== undefined) {
        result.groupsMapping = _clone(requested.groupsMapping);
    }
    return result;
}

/**
 * The start check of an enabled OIDC configuration (api/auth/oidc/config.validate), as field errors
 * @param {*} oidc the OIDC settings
 * @param {*} security { secureEnabled, enableRefreshCookieAuth, userRole }
 */
function oidcErrors(oidc, security) {
    if (!_isObject(oidc) || oidc.enabled !== true) {
        return [];
    }
    const validate = require('../api/auth/oidc/config').validate;
    const s = security || {};
    const messages = validate({ oidc: oidc, secureEnabled: !!s.secureEnabled, enableRefreshCookieAuth: !!s.enableRefreshCookieAuth, userRole: !!s.userRole });
    return messages.map(message => {
        const match = /^oidc\.(\w+)/.exec(message);
        let field = match ? 'oidc.' + match[1] : 'oidc.enabled';
        if (/secureEnabled|enableRefreshCookieAuth/.test(message)) {
            field = 'oidc.enabled';
        }
        return { field, message };
    });
}

/**
 * Copy for the browser: no OIDC client secret, only whether one is saved
 */
function sanitize(values) {
    const copy = _clone(values || {});
    if (_isObject(copy.oidc)) {
        copy.oidc.clientSecretSet = !!copy.oidc.clientSecret;
        delete copy.oidc.clientSecret;
    }
    return copy;
}

/**
 * The paths that differ between the settings in use and those of the next start: leaves of plugins and ha,
 * lists whole, oidc as one entry (its secret compared, never returned)
 */
function changes(inUse, nextSettings) {
    const a = pick(inUse);
    const b = pick(nextSettings);
    const same = (x, y) => JSON.stringify(x === undefined ? null : x) === JSON.stringify(y === undefined ? null : y);
    const paths = [];
    KEYS.forEach(key => {
        if (key === 'plugins' || key === 'ha') {
            Object.keys(Object.assign({}, a[key], b[key])).forEach(field => {
                if (!same(a[key][field], b[key][field])) {
                    paths.push(key + '.' + field);
                }
            });
        } else if (key === 'oidc') {
            const keys = Object.keys(Object.assign({}, a.oidc, b.oidc)).sort();
            const norm = o => keys.map(k => o[k]);
            if (!same(norm(a.oidc), norm(b.oidc))) {
                paths.push('oidc');
            }
        } else if (!same(a[key], b[key])) {
            paths.push(key);
        }
    });
    return paths;
}

module.exports = { SECTION, KEYS, GROUPS, DEFAULTS, RANGES, LOG_LEVELS, fromUser, pick, next, validate, mergeSecrets, oidcErrors, sanitize, changes };
