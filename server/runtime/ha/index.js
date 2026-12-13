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
        if (!enabled()) {
            return;
        }
        if (running) {
            // runtime restart, maybe with another project: the role must be the one of that project now
            await _claim();
            return;
        }
        running = true;
        role = Role.standby;            // until the first claim succeeds
        lastSuccess = 0;
        await _claim();
        timer = setInterval(_tick, _period());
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

    function _period() {
        return Math.max(1000, Math.floor(config().leaseSeconds * 1000 / 3));
    }

    /**
     * Timer tick: step down first if the lease runs out (also while a claim hangs), then claim
     */
    function _tick() {
        _expireCheck();
        return _claim();
    }

    /**
     * The active server steps down when its lease would expire before the next check: a standby
     * may take the lease as soon as it expires, two active servers must never overlap.
     * lastSuccess is the start of the last successful claim, never later than the database expiry base.
     */
    function _expireCheck() {
        if (role === Role.active && Date.now() + _period() >= lastSuccess + config().leaseSeconds * 1000) {
            _log('warn', 'ha: the lease could not be renewed in time');
            _setRole(Role.standby);
        }
    }

    async function _claim() {
        if (claiming) {
            return claiming;
        }
        claiming = (async () => {
            const cfg = config();
            const started = Date.now();
            try {
                const pid = await options.projectId();
                if (projectId !== null && projectId !== undefined && pid !== projectId) {
                    // another project is open: give up the lease of the old one, its standby takes over
                    await options.leaseStore.release(cfg.node);
                }
                projectId = pid;
                const result = await options.leaseStore.claim(projectId, cfg.node, cfg.leaseSeconds);
                lastClaim = result;
                if (result.mine) {
                    lastSuccess = started;
                    _setRole(Role.active);
                    _expireCheck();         // a claim that took too long is no lease to act on
                } else {
                    _setRole(Role.standby);
                }
            } catch (err) {
                _log('warn', `ha: lease claim failed: ${err && err.message || err}`);
                // without renewal the lease of another server can't be ours; ours runs out
                _expireCheck();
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

    return { start, stop, role: getRole, status, enabled, claimNow: _tick };
}

module.exports = { create, Role };
