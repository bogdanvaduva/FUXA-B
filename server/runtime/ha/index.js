/**
 * High availability (docs/specs/004-high-availability): the servers that open the same project on one
 * PostgreSQL store agree on one active server through a lease. Only the active server processes the
 * project (devices, alarms, scripts, ...). With HA off, the server is always active.
 */

'use strict';

const os = require('os');

const Role = { active: 'active', standby: 'standby' };

/**
 * @param {*} options { settings, logger, leaseStore, projectId: async () => id, onChange(role) }
 */
function create(options) {
    const logger = options.logger;
    var role = Role.active;
    var timer = null;
    var running = false;
    var lastSuccess = 0;
    var lastClaim = null;           // { owner, expiresAt, mine }
    var projectId = null;
    var warnedSqlite = false;
    var claiming = null;

    function config() {
        const ha = (options.settings && options.settings.ha) || {};
        const envEnabled = process.env.FUXA_HA_ENABLED;
        const enabled = envEnabled !== undefined ? /^(1|true|yes)$/i.test(envEnabled) : !!ha.enabled;
        return {
            enabled: enabled,
            node: process.env.FUXA_HA_NODE || ha.node || `${os.hostname()}:${process.pid}`,
            leaseSeconds: Math.max(3, Number(ha.leaseSeconds) || 15)
        };
    }

    function enabled() {
        const cfg = config();
        if (!cfg.enabled) {
            return false;
        }
        const storage = (options.settings && options.settings.storage) || {};
        if (storage.type !== 'postgres') {
            if (!warnedSqlite) {
                warnedSqlite = true;
                _log('warn', 'ha: high availability needs the PostgreSQL project storage, it is off');
            }
            return false;
        }
        return true;
    }

    /**
     * First claim at once, then every third of the lease time. Resolves after the first claim.
     */
    async function start() {
        if (!enabled() || running) {
            return;
        }
        running = true;
        role = Role.standby;            // until the first claim succeeds
        lastSuccess = 0;
        await _claim();
        const period = Math.max(1000, Math.floor(config().leaseSeconds * 1000 / 3));
        timer = setInterval(_claim, period);
    }

    /**
     * Stop claiming and release the lease (clean stop)
     */
    async function stop() {
        if (!running) {
            return;
        }
        running = false;
        clearInterval(timer);
        timer = null;
        if (claiming) {
            await claiming.catch(() => {});
        }
        try {
            await options.leaseStore.release(config().node);
        } catch (err) {
            _log('warn', `ha: release failed: ${err && err.message || err}`);
        }
        _setRole(Role.standby);
    }

    async function _claim() {
        if (claiming) {
            return claiming;
        }
        claiming = (async () => {
            const cfg = config();
            try {
                projectId = await options.projectId();
                const result = await options.leaseStore.claim(projectId, cfg.node, cfg.leaseSeconds);
                lastClaim = result;
                if (result.mine) {
                    lastSuccess = Date.now();
                    _setRole(Role.active);
                } else {
                    _setRole(Role.standby);
                }
            } catch (err) {
                _log('warn', `ha: lease claim failed: ${err && err.message || err}`);
                // without renewal the lease of another server can't be ours; ours expires after leaseSeconds
                if (role === Role.active && Date.now() - lastSuccess >= cfg.leaseSeconds * 1000) {
                    _setRole(Role.standby);
                }
            }
        })();
        try {
            await claiming;
        } finally {
            claiming = null;
        }
    }

    function _setRole(value) {
        if (role === value) {
            return;
        }
        role = value;
        _log('info', `ha: this server (${config().node}) is now ${value}` +
            (value === Role.standby && lastClaim && lastClaim.owner ? `, active: ${lastClaim.owner}` : ''));
        if (running || value === Role.standby) {
            try {
                options.onChange && options.onChange(value);
            } catch (err) {
                _log('error', `ha: role change failed: ${err && err.message || err}`);
            }
        }
    }

    function getRole() {
        return enabled() ? role : Role.active;
    }

    function status() {
        const cfg = config();
        return {
            enabled: enabled(),
            node: cfg.node,
            role: getRole(),
            projectId: projectId,
            owner: lastClaim ? lastClaim.owner : null,
            expiresAt: lastClaim ? lastClaim.expiresAt : null
        };
    }

    function _log(level, message) {
        if (logger && typeof logger[level] === 'function') {
            logger[level](message);
        }
    }

    return { start, stop, role: getRole, status, enabled, claimNow: _claim };
}

module.exports = { create, Role };
