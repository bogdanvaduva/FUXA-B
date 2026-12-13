/**
 * Security settings stored with the users (docs/specs/006-security-in-project-store):
 * with the PostgreSQL users store they are in the table security_settings of the storage schema and every FUXA
 * of the schema applies them; with the SQLite users store they stay in mysettings.json (ADR-001).
 */

'use strict';

const utils = require('../utils');

// the settings that go with the users; the others (rate limits, Node-RED, HTTPS, OIDC, ...) stay local
const SECURITY_KEYS = ['secureEnabled', 'secureOnlyEditor', 'userRole', 'tokenExpiresIn', 'enableRefreshCookieAuth',
    'refreshTokenExpiresIn', 'secretCode'];

/**
 * The security values of the settings (only the defined ones)
 */
function pick(settings) {
    const values = {};
    SECURITY_KEYS.forEach(key => {
        if (settings && settings[key] !== undefined) {
            values[key] = settings[key];
        }
    });
    return values;
}

/**
 * Apply the security settings of the users store to settings, or store the settings' ones when it has none.
 * Resolve { source: 'local' | 'seeded' | 'store', changed, signOut }
 *  changed: settings got other values (the authentication must be initialized again)
 *  signOut: the authentication turned on or its secret changed (the signed in users sign in again)
 * @param {*} settings application settings (changed in place)
 * @param {*} storage usrstorage
 */
async function sync(settings, storage) {
    if (!storage || typeof storage.backend !== 'function' || storage.backend() !== 'postgres') {
        return { source: 'local', changed: false, signOut: false };
    }
    const stored = await storage.getSecurity();
    if (!stored) {
        if (settings.secureEnabled && !settings.secretCode) {
            settings.secretCode = utils.generateSecretCode();
        }
        await storage.setSecurity(pick(settings));
        return { source: 'seeded', changed: false, signOut: false };
    }
    const before = pick(settings);
    SECURITY_KEYS.forEach(key => {
        if (stored[key] !== undefined) {
            settings[key] = stored[key];
        }
    });
    const after = pick(settings);
    const changed = SECURITY_KEYS.some(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    const signOut = (!before.secureEnabled && !!after.secureEnabled) || (before.secretCode !== after.secretCode);
    return { source: 'store', changed, signOut: changed && signOut };
}

/**
 * Store the security settings with the users (PostgreSQL); resolve false with SQLite
 */
async function save(settings, storage) {
    if (!storage || typeof storage.backend !== 'function' || storage.backend() !== 'postgres') {
        return false;
    }
    return storage.setSecurity(pick(settings));
}

module.exports = { SECURITY_KEYS, pick, sync, save };
