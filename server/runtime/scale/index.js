/**
 * Scaled mode (docs/specs/021-horizontal-scaling, design §4.1): one project spread over front servers
 * (views, sockets, REST) and workers (devices, history, alarms, scripts, scheduler), sharing values
 * and commands over Redis Streams and coordination over the PostgreSQL project store.
 *
 * This module is the only part of runtime/scale loaded when scaled mode is off: it reads the
 * settings and, when scaled mode is on, checks the store type and Redis before the server processes
 * anything. A failed check is logged and retried; the server serves the editor and the API meanwhile.
 */

'use strict';

const os = require('os');

const Roles = ['front', 'worker', 'both'];
const RETRY_MS = 10000;
const PING_TIMEOUT_MS = 10000;

/**
 * The scaled-mode settings, with the environment applied
 * @param {*} settings server settings
 * @param {*} env process.env
 * @returns { enabled, role, node, redis, heartbeatMs, commandTimeoutMs, shardLeaseSeconds,
 *            rebalanceMinIntervalSec, streamMaxLen, warnings[] }
 */
function config(settings, env) {
    env = env || process.env;
    const scale = (settings && settings.scale) || {};
    const ha = (settings && settings.ha) || {};
    const warnings = [];
    const enabled = !!scale.enabled;
    const envRole = env.FUXA_ROLE ? String(env.FUXA_ROLE).trim().toLowerCase() : '';
    let role = Roles.includes(scale.role) ? scale.role : 'both';
    if (scale.role && !Roles.includes(scale.role)) {
        warnings.push(`scale: unknown role '${scale.role}' in the settings, 'both' is used`);
    }
    if (Roles.includes(envRole)) {
        if (enabled) {
            role = envRole;
        } else {
            warnings.push(`scale: FUXA_ROLE=${envRole} is ignored, scaled mode is off`);
        }
    } else if (envRole && envRole !== 'gateway' && envRole !== 'server' && enabled) {
        warnings.push(`scale: unknown FUXA_ROLE '${envRole}', the role '${role}' is used`);
    }
    const port = (settings && settings.uiPort) || 1881;
    const node = String(env.FUXA_NODE || scale.node || env.FUXA_HA_NODE || ha.node || `${os.hostname()}:${port}`).trim();
    const redis = Object.assign({ url: 'redis://127.0.0.1:6379', sentinels: null, name: 'mymaster', password: '', tls: false, prefix: 'fuxa' },
        scale.redis || {});
    const maxLen = Object.assign({ values: 100000, events: 10000, commands: 10000 }, scale.streamMaxLen || {});
    return {
        enabled: enabled,
        role: role,
        node: node,
        redis: redis,
        heartbeatMs: Math.max(250, Number(scale.heartbeatMs) || 2000),
        commandTimeoutMs: Math.max(100, Number(scale.commandTimeoutMs) || 5000),
        shardLeaseSeconds: Math.max(3, Number(scale.shardLeaseSeconds) || 15),
        rebalanceMinIntervalSec: Math.max(0, Number(scale.rebalanceMinIntervalSec) || 60),
        streamMaxLen: maxLen,
        warnings: warnings
    };
}

/**
 * @param {*} options { settings, logger, ping: async (cfg) => void (default: Redis PING),
 *                      retryMs, env,
 *                      bus: (cfg, logger, metrics) => bus (default: runtime/scale/bus.js on ioredis; tests: memory bus),
 *                      control: (settings, logger) => control plane (default: runtime/scale/control.js; tests: memory) }
 */
function create(options) {
    const logger = options.logger || console;
    const retryMs = options.retryMs || RETRY_MS;
    var cfg = config(options.settings, options.env);
    var state = cfg.enabled ? 'stopped' : 'off';  // off | stopped | checking | waiting | ready
    var reason = null;
    var timer = null;
    var running = false;
    var readyListeners = [];
    var readyWaiters = [];

    for (const warning of cfg.warnings) {
        _log('warn', warning);
    }

    /**
     * Check the store and Redis; on failure retry every retryMs. Resolves after the first check.
     */
    async function start() {
        if (!cfg.enabled) {
            return status();
        }
        if (running) {
            return status();
        }
        running = true;
        const ha = (options.settings && options.settings.ha) || {};
        if (ha.enabled || /^(1|true|yes)$/i.test(process.env.FUXA_HA_ENABLED || '')) {
            _log('warn', 'scale: high availability (ha.enabled) is ignored in scaled mode');
        }
        _log('info', `scale: scaled mode, node ${cfg.node}, role ${cfg.role}`);
        await _check();
        return status();
    }

    async function _check() {
        timer = null;
        if (!running) {
            return;
        }
        state = 'checking';
        const failure = await _failure();
        if (!running) {
            return;
        }
        if (failure) {
            const changed = failure !== reason;
            reason = failure;
            state = 'waiting';
            if (changed) {
                _log('error', `scale: ${failure}; nothing is processed, checked again every ${Math.round(retryMs / 1000)} s`);
            }
            timer = setTimeout(_check, retryMs);
            if (timer.unref) {
                timer.unref();
            }
            return;
        }
        if (reason) {
            _log('info', 'scale: the checks pass now');
        }
        reason = null;
        state = 'ready';
        const waiters = readyWaiters;
        readyWaiters = [];
        waiters.forEach(resolve => resolve(true));
        for (const listener of readyListeners) {
            try {
                await listener();
            } catch (err) {
                _log('error', `scale: start after the checks failed: ${err && err.message || err}`);
            }
        }
    }

    async function _failure() {
        const storage = (options.settings && options.settings.storage) || {};
        if (storage.type !== 'postgres') {
            return 'scaled mode needs the PostgreSQL project storage (storage.type postgres)';
        }
        try {
            await _withTimeout((options.ping || _redisPing)(cfg), PING_TIMEOUT_MS);
        } catch (err) {
            return `Redis is not reachable (${_redisName(cfg.redis)}): ${err && err.message || err}`;
        }
        return null;
    }

    function stop() {
        running = false;
        const closing = stopNode().catch(() => {}).then(async () => {
            if (nodeBus && nodeBus.close) {
                await nodeBus.close();
            }
            if (nodeControl && nodeControl.close) {
                await nodeControl.close();
            }
            nodeBus = nodeControl = null;
        });
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        if (cfg.enabled) {
            state = 'stopped';
        }
        const waiters = readyWaiters;
        readyWaiters = [];
        waiters.forEach(resolve => resolve(false));
        return closing;
    }

    /**
     * fn is called (and awaited) each time the checks pass after a failure, and at the first success
     */
    function onReady(fn) {
        readyListeners.push(fn);
    }

    /**
     * Resolves true when the checks pass, false when stopped first
     */
    function whenReady() {
        if (state === 'ready') {
            return Promise.resolve(true);
        }
        if (!running) {
            return Promise.resolve(false);
        }
        return new Promise(resolve => readyWaiters.push(resolve));
    }

    function isReady() {
        return state === 'ready';
    }

    /**
     * Health for load balancers (GET /api/ha/health in scaled mode): 200 on a ready front node
     */
    function health() {
        const front = cfg.role === 'front' || cfg.role === 'both';
        const ok = front && state === 'ready';
        return { status: ok ? 200 : 503, body: { role: cfg.role, node: cfg.node, ready: state === 'ready' } };
    }

    function status() {
        return { enabled: cfg.enabled, role: cfg.role, node: cfg.node, state: state, reason: reason };
    }

    var node = null;
    var nodeBus = null;
    var nodeControl = null;

    /**
     * Start the node of the open project (after the checks): roles, bus, shards, leases (runtime/scale/node.js)
     * @param {*} hooks the runtime parts, see runtime/scale/node.js
     */
    async function startNode(hooks) {
        if (node) {
            return node;
        }
        nodeBus = nodeBus || (options.bus ? options.bus(cfg, logger, hooks.metrics)
            : require('./bus').create({ config: cfg, logger: logger, metrics: hooks.metrics }));
        nodeControl = nodeControl || (options.control ? options.control(options.settings, logger)
            : require('./control').create({ settings: options.settings, logger: logger }));
        const created = require('./node').create(Object.assign({}, hooks, {
            config: cfg, bus: nodeBus, control: nodeControl, logger: logger, settings: options.settings,
            intervals: options.intervals
        }));
        node = created;
        try {
            await created.start();
        } catch (err) {
            node = null;
            await created.stop().catch(() => {});
            throw err;
        }
        return created;
    }

    async function stopNode() {
        const current = node;
        node = null;
        if (current) {
            await current.stop();
        }
    }

    /**
     * GET /api/scale/status in scaled mode (data-model §1)
     */
    async function clusterStatus() {
        if (node) {
            return Object.assign(await node.status(), { role: cfg.role, state: state });
        }
        return { enabled: cfg.enabled, node: cfg.node, role: cfg.role, state: state, reason: reason, nodes: [], shards: [], projectLeases: [] };
    }

    function _log(level, message) {
        if (logger && typeof logger[level] === 'function') {
            logger[level](message);
        }
    }

    return {
        get enabled() { return cfg.enabled; },
        get role() { return cfg.role; },
        get node() { return cfg.node; },
        get config() { return cfg; },
        isFront: () => cfg.enabled ? cfg.role !== 'worker' : true,
        isWorker: () => cfg.enabled ? cfg.role !== 'front' : true,
        get cluster() { return node; },
        start, stop, onReady, whenReady, isReady, health, status, startNode, stopNode, clusterStatus
    };
}

function _withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        Promise.resolve(promise).finally(() => clearTimeout(timer)),
        new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} s`)), ms);
        })
    ]);
}

function _redisPing(cfg) {
    // loaded only in scaled mode
    return require('./redis').ping(cfg.redis);
}

function _redisName(redis) {
    if (redis && Array.isArray(redis.sentinels) && redis.sentinels.length) {
        return `sentinels ${redis.sentinels.map(s => `${s.host}:${s.port}`).join(', ')} / ${redis.name}`;
    }
    // never log a password in the url
    return String((redis && redis.url) || '').replace(/\/\/[^@/]*@/, '//***@');
}

module.exports = { create, config, Roles };
