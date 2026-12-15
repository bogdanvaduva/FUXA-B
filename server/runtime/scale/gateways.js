/**
 * Gateways in scaled mode (docs/specs/021-horizontal-scaling, design §5.5, FR-14, AC-10): a gateway connects to
 * a front server (its hub, runtime/gateway/hub.js, unchanged); the devices it reads run on the worker that owns
 * the shard gw:<gatewayId>.
 *  - createFront: on a front, records the gateways connected here in the bus hash gw (gatewayId -> node) and
 *    forwards the hub events of their devices (values, backfill, health, offline) as command gateway-in to the
 *    owner; answers the command gateway-out (write, browse, attributes, entry) from the workers on its hub.
 *  - createRemoteHub: on a worker, stands in for the hub that the gateway proxies use (runtime.gatewayHub):
 *    same functions, events from gateway-in, requests as gateway-out to the front the gateway is connected to.
 */

'use strict';

const { busError } = require('./bus');

const REFRESH_MS = 2000;
const BACKFILL_TIMEOUT_MS = 30000;

function _key(projectId, deviceId) {
    return `${Number(projectId)}|${deviceId}`;
}

/**
 * @param {*} options { bus, hub, node, projectId: () => id, definitions: () => defs,
 *                      ownerOfShard: (projectId, shard) => node, timeoutMs, logger, metrics }
 */
function createFront(options) {
    const bus = options.bus;
    const hub = options.hub;
    const subscriptions = new Map();        // deviceKey -> { gatewayId, unsubscribe }
    const published = new Set();            // gateway ids written to the bus hash by this node
    var timer = null;
    var failure = null;

    function start() {
        if (!timer) {
            timer = setInterval(() => refresh(), REFRESH_MS);
            timer.unref && timer.unref();
        }
        return refresh();
    }

    /**
     * Follow the devices read by gateways, and record the gateways connected here
     */
    async function refresh() {
        const pid = Number(options.projectId());
        const wanted = new Map();
        for (const device of Object.values(options.definitions() || {})) {
            if (device && device.gateway && device.id !== '0') {
                wanted.set(_key(pid, device.id), { deviceId: device.id, gatewayId: device.gateway });
            }
        }
        for (const [k, sub] of Array.from(subscriptions)) {
            const w = wanted.get(k);
            if (!w || w.gatewayId !== sub.gatewayId) {
                sub.unsubscribe();
                subscriptions.delete(k);
            }
        }
        wanted.forEach((w, k) => {
            if (!subscriptions.has(k)) {
                const unsubscribe = hub.subscribe(pid, w.deviceId, (event) => _forward(pid, w.deviceId, w.gatewayId, event));
                subscriptions.set(k, { gatewayId: w.gatewayId, unsubscribe });
            }
        });
        const gatewayIds = new Set(Array.from(wanted.values()).map(w => w.gatewayId));
        try {
            for (const id of gatewayIds) {
                if (hub.isConnected(id)) {
                    await bus.setGateway(id, options.node);
                    published.add(id);
                } else if (published.has(id)) {
                    await _unpublish(id);
                }
            }
            for (const id of Array.from(published)) {
                if (!gatewayIds.has(id)) {
                    await _unpublish(id);
                }
            }
        } catch (err) {
            // the bus is down: written again at the next refresh
        }
    }

    async function _unpublish(id) {
        const current = (await bus.getGateways())[id];
        if (current === options.node) {
            await bus.setGateway(id, null);
        }
        published.delete(id);
    }

    async function _forward(projectId, deviceId, gatewayId, event) {
        let owner = options.ownerOfShard(projectId, `gw:${gatewayId}`);
        if (!owner && options.refreshOwners) {
            // the shard may have been claimed since the last refresh of the owners
            await options.refreshOwners();
            owner = options.ownerOfShard(projectId, `gw:${gatewayId}`);
        }
        if (!owner) {
            _fail(`no worker runs the devices of gateway ${gatewayId}, its ${event.type} are dropped`);
            options.metrics && options.metrics.counter('gateway.forward.dropped').inc();
            return Promise.resolve(false);
        }
        const timeoutMs = event.type === 'backfill' ? BACKFILL_TIMEOUT_MS : options.timeoutMs;
        return bus.sendCommand(owner, { type: 'gateway-in', projectId, deviceId, gatewayId, event }, { timeoutMs }).then(() => {
            failure = null;
            return true;
        }, err => {
            _fail(`gateway ${gatewayId} ${event.type} not forwarded to ${owner}: ${err && err.code || err && err.message || err}`);
            return false;
        });
    }

    function _fail(message) {
        if (failure !== message) {
            failure = message;
            options.logger && options.logger.warn(`scale: ${message}`);
        }
    }

    /**
     * The command gateway-out of a worker: run on the hub the gateway is connected to
     */
    async function handleOut(cmd) {
        if (!hub.isConnected(cmd.gatewayId)) {
            throw busError('no-owner', `gateway ${cmd.gatewayId} is not connected here`);
        }
        switch (cmd.op) {
            case 'write':
                return hub.write(cmd.gatewayId, cmd.projectId, cmd.deviceId, cmd.tagId, cmd.value);
            case 'browse':
                return hub.browse(cmd.gatewayId, cmd.projectId, cmd.deviceId, cmd.node);
            case 'attributes':
                return hub.readNodeAttribute(cmd.gatewayId, cmd.projectId, cmd.deviceId, cmd.node);
            case 'entry':
                return hub.getEntry(cmd.projectId, cmd.deviceId);
            default:
                throw busError('refused', `unknown gateway request ${cmd.op}`);
        }
    }

    async function stop() {
        clearInterval(timer);
        timer = null;
        subscriptions.forEach(sub => sub.unsubscribe());
        subscriptions.clear();
        for (const id of Array.from(published)) {
            await _unpublish(id).catch(() => {});
        }
    }

    return {
        start, stop, refresh, handleOut,
        connected: () => Array.from(published),
        forward: _forward
    };
}

/**
 * @param {*} options { bus, base: the local hub or null, projectId: () => id, timeoutMs, logger }
 */
function createRemoteHub(options) {
    const bus = options.bus;
    const listeners = new Map();            // deviceKey -> Set<fn>
    const entries = new Map();              // deviceKey -> { values, status, receivedAt }
    var fronts = {};                        // gatewayId -> front node
    var timer = null;

    function start() {
        if (!timer) {
            timer = setInterval(() => refresh(), REFRESH_MS);
            timer.unref && timer.unref();
        }
        return refresh();
    }

    async function refresh() {
        try {
            fronts = await bus.getGateways();
        } catch (err) {
            fronts = {};
        }
    }

    function _request(gatewayId, payload) {
        const front = fronts[gatewayId];
        if (!front) {
            return Promise.reject(busError('no-owner', `gateway ${gatewayId} is not connected`));
        }
        return bus.sendCommand(front, Object.assign({ type: 'gateway-out', gatewayId }, payload), { timeoutMs: options.timeoutMs });
    }

    const hub = Object.create(options.base || {});
    Object.assign(hub, {
        isRemote: true,
        isConnected: (gatewayId) => !!fronts[gatewayId],
        getActiveProjectId: async () => options.projectId(),
        getEntry: (projectId, deviceId) => entries.get(_key(projectId, deviceId)) || null,
        subscribe(projectId, deviceId, fn) {
            const k = _key(projectId, deviceId);
            if (!listeners.has(k)) {
                listeners.set(k, new Set());
            }
            listeners.get(k).add(fn);
            // the current values and status of the device, from the hub of the front
            const gatewayId = _gatewayOf(projectId, deviceId);
            if (gatewayId) {
                _request(gatewayId, { op: 'entry', projectId: Number(projectId), deviceId }).then(entry => {
                    if (entry && listeners.get(k) && listeners.get(k).has(fn)) {
                        entries.set(k, entry);
                        fn({ type: 'values', values: entry.values || {}, snapshot: true });
                        fn({ type: 'health', status: entry.status, receivedAt: entry.receivedAt });
                    }
                }, () => {});
            }
            return () => {
                const set = listeners.get(k);
                if (set) {
                    set.delete(fn);
                    if (!set.size) {
                        listeners.delete(k);
                    }
                }
            };
        },
        write: (gatewayId, projectId, deviceId, tagId, value) =>
            _request(gatewayId, { op: 'write', projectId: Number(projectId), deviceId, tagId, value }).then(ok => !!ok, () => false),
        browse: (gatewayId, projectId, deviceId, node) => _request(gatewayId, { op: 'browse', projectId: Number(projectId), deviceId, node }),
        readNodeAttribute: (gatewayId, projectId, deviceId, node) => _request(gatewayId, { op: 'attributes', projectId: Number(projectId), deviceId, node })
    });

    // the gateway of each device, from the definitions given with setDevices
    var gatewayOfDevice = new Map();
    function _gatewayOf(projectId, deviceId) {
        return gatewayOfDevice.get(_key(projectId, deviceId)) || null;
    }

    /**
     * deviceId -> gatewayId of the project (from the definitions), so a subscription can fetch the entry
     */
    function setDevices(projectId, definitions) {
        const map = new Map();
        Object.values(definitions || {}).forEach(d => {
            if (d && d.gateway) {
                map.set(_key(projectId, d.id), d.gateway);
            }
        });
        gatewayOfDevice = map;
    }

    /**
     * The command gateway-in from a front
     */
    function handleIn(cmd) {
        const k = _key(cmd.projectId, cmd.deviceId);
        const event = cmd.event || {};
        let entry = entries.get(k);
        if (event.type === 'values') {
            entry = entry || { values: {}, status: null, receivedAt: 0 };
            Object.assign(entry.values, event.values || {});
            entries.set(k, entry);
        } else if (event.type === 'health') {
            entry = entry || { values: {}, status: null, receivedAt: 0 };
            entry.status = event.status;
            entry.receivedAt = event.receivedAt;
            entries.set(k, entry);
        } else if (event.type === 'offline') {
            entries.delete(k);
        }
        const set = listeners.get(k);
        let delivered = 0;
        if (set) {
            for (const fn of Array.from(set)) {
                try {
                    fn(event);
                    delivered++;
                } catch (err) {
                    options.logger && options.logger.error(`scale: gateway event: ${err && err.message || err}`);
                }
            }
        }
        return delivered;
    }

    function stop() {
        clearInterval(timer);
        timer = null;
    }

    return { hub, start, stop, refresh, handleIn, setDevices };
}

module.exports = { createFront, createRemoteHub, BACKFILL_TIMEOUT_MS };
