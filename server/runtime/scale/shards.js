/**
 * Shards of the scaled mode (docs/specs/021-horizontal-scaling, design §5.2, FR-16, FR-17, FR-19):
 * the devices of a project are spread over the workers by shard. A device read by a gateway belongs to
 * the shard of its gateway (gw:<gatewayId>, every device of that gateway together), any other device to
 * its own shard (d:<deviceId>), the FUXA server device ('0') included.
 *
 *  - createWorker: on a worker, holds the leases of the shards the coordinator assigned to it, starts and
 *    stops their devices, renews the leases and stops every shard before its lease can expire when the
 *    store cannot be reached (fencing): two workers never run the same device;
 *  - createCache: the owner of each shard (and the holder of each project lease), refreshed every 2 s and at
 *    once after a no-owner answer: used to send the commands.
 */

'use strict';

const SERVER_DEVICE = '0';
const FENCE_MARGIN_MS = 2000;

function shardOf(device) {
    if (device && device.gateway && device.id !== SERVER_DEVICE) {
        return `gw:${device.gateway}`;
    }
    return `d:${device && device.id}`;
}

/**
 * @param {*} definitions { deviceId: device } (the server device included)
 * @returns Map<shard, { weight, devices: [deviceId] }>, weight = tag count (min 1)
 */
function shardsOf(definitions) {
    const shards = new Map();
    for (const [id, device] of Object.entries(definitions || {})) {
        if (!device) {
            continue;
        }
        const shard = shardOf(Object.assign({ id: id }, device, { id: device.id || id }));
        let item = shards.get(shard);
        if (!item) {
            item = { weight: 0, devices: [] };
            shards.set(shard, item);
        }
        item.devices.push(device.id || id);
        item.weight += Object.keys(device.tags || {}).length;
    }
    shards.forEach(item => { item.weight = Math.max(1, item.weight); });
    return shards;
}

/**
 * deviceId -> shard of a definitions object, cached per object
 */
function deviceShardMap() {
    var source = null;
    var map = new Map();
    return function (definitions) {
        if (definitions !== source) {
            source = definitions;
            map = new Map();
            for (const [id, device] of Object.entries(definitions || {})) {
                if (device) {
                    map.set(String(device.id || id), shardOf(Object.assign({ id: id }, device, { id: device.id || id })));
                }
            }
        }
        return map;
    };
}

/**
 * @param {*} options {
 *   control, node, config: { shardLeaseSeconds }, logger,
 *   projectId: () => id, definitions: () => { deviceId: device },
 *   onStart: async (projectId, shard, deviceIds, epoch), onStop: async (projectId, shard, deviceIds, reason),
 *   clock: () => ms (monotonic, default performance.now), intervalMs, fenceCheckMs
 * }
 */
function createWorker(options) {
    const control = options.control;
    const node = options.node;
    const seconds = options.config.shardLeaseSeconds;
    const clock = options.clock || (() => require('perf_hooks').performance.now());
    const intervalMs = options.intervalMs || Math.max(500, Math.round(seconds * 1000 / 3));
    const logger = options.logger;
    const deviceShard = deviceShardMap();
    const held = new Map();             // `${pid}|${shard}` -> { projectId, shard, epoch, devices: [] }
    var renewedAt = null;               // clock() taken before the last successful renewal
    var timer = null;
    var fenceTimer = null;
    var running = false;
    var ticking = null;
    var failure = null;

    function start() {
        if (running) {
            return;
        }
        running = true;
        renewedAt = clock();
        const loop = () => {
            timer = setTimeout(() => {
                tick().finally(() => running && loop());
            }, intervalMs);
            timer.unref && timer.unref();
        };
        tick().finally(() => running && loop());
        fenceTimer = setInterval(fence, Math.min(1000, options.fenceCheckMs || 500));
        fenceTimer.unref && fenceTimer.unref();
    }

    /**
     * One round: renew, then release what is no longer assigned here, then claim what is
     */
    function tick() {
        if (ticking) {
            return ticking;
        }
        ticking = _tick().catch(err => _fail(err)).finally(() => { ticking = null; });
        return ticking;
    }

    async function _tick() {
        if (!running) {
            return;
        }
        const pid = Number(options.projectId());
        const t0 = clock();
        const renewed = await control.renewShards(node, seconds);
        renewedAt = t0;
        if (failure) {
            logger && logger.info('scale: the shard leases are renewed again');
            failure = null;
        }
        const still = new Set(renewed.map(r => `${r.projectId}|${r.shard}`));
        for (const [k, item] of Array.from(held)) {
            if (!still.has(k)) {
                held.delete(k);
                logger && logger.warn(`scale: lease of shard ${item.shard} lost, its devices are stopped`);
                await _stop(item, 'lost');
            }
        }
        const shards = shardsOf(options.definitions());
        const assignments = await control.assignments();
        const mine = new Set(assignments.filter(a => Number(a.projectId) === pid && a.target === node).map(a => a.shard));
        // release first, so the new owner can claim
        for (const [k, item] of Array.from(held)) {
            if (item.projectId !== pid || !mine.has(item.shard) || !shards.has(item.shard)) {
                held.delete(k);
                await _stop(item, 'released');
                await control.releaseShard(item.projectId, item.shard, node);
            }
        }
        for (const shard of mine) {
            const k = `${pid}|${shard}`;
            if (held.has(k) || !shards.has(shard) || !running) {
                continue;
            }
            const epoch = await control.claimShard(pid, shard, node, seconds);
            if (epoch === null) {
                continue;               // the previous owner still holds it: next round
            }
            const item = { projectId: pid, shard: shard, epoch: epoch, devices: shards.get(shard).devices.slice() };
            held.set(k, item);
            try {
                await options.onStart(pid, shard, item.devices.slice(), epoch);
            } catch (err) {
                logger && logger.error(`scale: start of shard ${shard} failed: ${err && err.message || err}`);
            }
        }
    }

    /**
     * Fencing (FR-17): the leases could not be renewed for almost their whole time, stop every shard
     */
    function fence() {
        if (!running || !held.size || renewedAt === null) {
            return;
        }
        if (clock() - renewedAt > seconds * 1000 - FENCE_MARGIN_MS) {
            logger && logger.error(`scale: shard leases not renewed for ${Math.round((clock() - renewedAt) / 1000)} s, ` +
                `the devices of ${held.size} shard(s) are stopped`);
            const items = Array.from(held.values());
            held.clear();
            items.forEach(item => _stop(item, 'fenced'));
        }
    }

    async function _stop(item, reason) {
        try {
            await options.onStop(item.projectId, item.shard, item.devices.slice(), reason);
        } catch (err) {
            logger && logger.error(`scale: stop of shard ${item.shard} failed: ${err && err.message || err}`);
        }
    }

    function _fail(err) {
        const message = err && err.message || String(err);
        if (failure !== message) {
            failure = message;
            logger && logger.warn(`scale: shard leases: ${message}`);
        }
    }

    /**
     * The devices of the held shards changed (project change, FR-22): the shard's device list follows
     * @returns { added: [], removed: [] } per held shard, for the caller to start / stop
     */
    function syncDevices() {
        const shards = shardsOf(options.definitions());
        const result = [];
        held.forEach(item => {
            const now = shards.has(item.shard) ? shards.get(item.shard).devices : [];
            const before = new Set(item.devices);
            const after = new Set(now);
            result.push({
                projectId: item.projectId, shard: item.shard,
                added: now.filter(id => !before.has(id)), removed: item.devices.filter(id => !after.has(id))
            });
            item.devices = now.slice();
        });
        return result;
    }

    async function stop() {
        running = false;
        clearTimeout(timer);
        clearInterval(fenceTimer);
        timer = fenceTimer = null;
        if (ticking) {
            await ticking.catch(() => {});
        }
        const items = Array.from(held.values());
        held.clear();
        for (const item of items) {
            await _stop(item, 'stopped');
            await control.releaseShard(item.projectId, item.shard, node).catch(() => {});
        }
    }

    function ownsShard(projectId, shard) {
        return held.has(`${Number(projectId)}|${shard}`);
    }

    function owns(projectId, deviceId) {
        const shard = deviceShard(options.definitions()).get(String(deviceId));
        return !!shard && ownsShard(projectId, shard);
    }

    function epochOf(projectId, deviceId) {
        const shard = deviceShard(options.definitions()).get(String(deviceId));
        const item = shard ? held.get(`${Number(projectId)}|${shard}`) : null;
        return item ? item.epoch : 0;
    }

    return {
        start, stop, tick, fence, syncDevices, owns, ownsShard, epochOf,
        held: () => Array.from(held.values()).map(item => ({ projectId: item.projectId, shard: item.shard, epoch: item.epoch, devices: item.devices.slice() })),
        get renewedAt() { return renewedAt; }
    };
}

/**
 * @param {*} options { control, definitions: () => defs, refreshMs (2000), logger }
 */
function createCache(options) {
    const control = options.control;
    const deviceShard = deviceShardMap();
    var owners = new Map();             // `${pid}|${shard}` -> { owner, epoch }
    var holders = new Map();            // pid -> owner
    var timer = null;
    var refreshing = null;
    var failure = null;

    function start() {
        if (timer) {
            return refresh();
        }
        timer = setInterval(() => refresh(), options.refreshMs || 2000);
        timer.unref && timer.unref();
        return refresh();
    }

    function refresh() {
        if (refreshing) {
            return refreshing;
        }
        refreshing = (async () => {
            const [leases, projectLeases] = await Promise.all([control.shardLeases(), control.projectLeases()]);
            const next = new Map();
            leases.filter(l => l.valid).forEach(l => next.set(`${l.projectId}|${l.shard}`, { owner: l.owner, epoch: l.epoch }));
            const nextHolders = new Map();
            projectLeases.filter(l => l.valid).forEach(l => nextHolders.set(Number(l.projectId), l.owner));
            owners = next;
            holders = nextHolders;
            failure = null;
        })().catch(err => {
            const message = err && err.message || String(err);
            if (failure !== message) {
                failure = message;
                options.logger && options.logger.warn(`scale: shard owners not refreshed: ${message}`);
            }
        }).finally(() => { refreshing = null; });
        return refreshing;
    }

    function ownerOfShard(projectId, shard) {
        const item = owners.get(`${Number(projectId)}|${shard}`);
        return item ? item.owner : null;
    }

    function ownerOf(projectId, deviceId) {
        const shard = deviceShard(options.definitions()).get(String(deviceId));
        const owner = shard ? ownerOfShard(projectId, shard) : null;
        if (!owner) {
            refresh();                  // a no-owner answer: refresh at once for the next one
        }
        return owner;
    }

    function holderOf(projectId) {
        const owner = holders.get(Number(projectId)) || null;
        if (!owner) {
            refresh();
        }
        return owner;
    }

    function stop() {
        clearInterval(timer);
        timer = null;
    }

    return { start, stop, refresh, ownerOf, ownerOfShard, holderOf, shardOfDevice: (id) => deviceShard(options.definitions()).get(String(id)) || null };
}

module.exports = { shardOf, shardsOf, createWorker, createCache, SERVER_DEVICE };
