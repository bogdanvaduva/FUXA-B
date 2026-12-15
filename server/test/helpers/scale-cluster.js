'use strict';

/**
 * A scaled installation in one process for the tests (spec 021 design §7): nodes of runtime/scale/node.js (front,
 * worker, both) for one project, with simulated devices on the workers, sharing a bus and a control plane:
 *  - memory (default): test/helpers/memory-bus.js + test/helpers/memory-control.js;
 *  - real: Redis (FUXA_TEST_REDIS, own key prefix) + PostgreSQL (FUXA_TEST_PG, own schema).
 *
 *   const cluster = await createCluster({ real: false, devices: { a: {...} } });
 *   const f1 = await cluster.add('f1', 'front');
 *   const w1 = await cluster.add('w1', 'worker');
 *   await cluster.until(() => ...);
 */

const EventEmitter = require('events');
const scaleModule = require('../../runtime/scale');
const nodeModule = require('../../runtime/scale/node');
const projectRuntimeModule = require('../../runtime/project-runtime');
const tagPermissionModule = require('../../runtime/devices/tag-permission');
const { createHub, createMemoryBus } = require('./memory-bus');
const { memoryControl } = require('./memory-control');

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * Simulated devices manager of a node (the open project's runtime/devices): runs the devices the filter allows,
 * records every start and stop, a write sets the value and emits it like a driver
 */
function simulatedDevices(name, cluster, events) {
    var filter = null;
    const running = new Map();          // deviceId -> { values }
    const tagPermission = tagPermissionModule.create();
    const self = {
        writes: [],
        running,
        init() {},
        setFilter(fn) { filter = fn; },
        async start() {
            for (const device of Object.values(cluster.definitions())) {
                if (!filter || filter(device)) {
                    self.updateDevice(device);
                }
            }
        },
        async stop() {
            Array.from(running.keys()).forEach(id => self.stopDevice({ id }));
        },
        updateDevice(device) {
            if (filter && !filter(device)) {
                self.stopDevice(device);
                return;
            }
            cluster.started(name, device.id);
            running.set(device.id, { values: {} });
            events.emit('device-status:changed', { id: device.id, status: 'connect-ok' });
        },
        async stopDevice(device) {
            if (running.delete(device.id)) {
                cluster.stopped(name, device.id);
            }
            return true;
        },
        runs: (id) => running.has(id),
        getDevicesStatus() {
            const result = {};
            running.forEach((v, id) => { result[id] = 'connect-ok'; });
            return result;
        },
        getDevicesValues() {
            const result = {};
            running.forEach((v, id) => { result[id] = v.values; });
            return result;
        },
        /** a driver read: the value of a tag of a running device */
        read(deviceId, tagId, value, timestamp) {
            const device = running.get(deviceId);
            if (!device) {
                throw new Error(`${name} does not run ${deviceId}`);
            }
            device.values[tagId] = { id: tagId, value, timestamp: timestamp || Date.now() };
            events.emit('device-value:changed', { id: deviceId, values: { [tagId]: device.values[tagId] } });
        },
        async setTagValue(tagId, value) {
            const deviceId = Object.values(cluster.definitions()).find(d => d.tags && d.tags[tagId]).id;
            return self.setDeviceValue(deviceId, tagId, value);
        },
        async setDeviceValue(deviceId, tagId, value) {
            self.writes.push([deviceId, tagId, value]);
            if (running.has(deviceId)) {
                self.read(deviceId, tagId, value);
            }
            return true;
        },
        getSupportedProperty: async () => ({ local: name }),
        getRequestResult: async () => ({ local: name }),
        browseForDevices: async () => [],
        tagPermission
    };
    return self;
}

/**
 * Simulated managers of the project worker (alarms with a snapshot, scripts, notificator)
 */
function simulatedManagers(log) {
    return {
        alarms: (context) => {
            const items = [];
            return {
                start: async () => { log.push(['alarms.start', context.projectId]); },
                stop: async () => { log.push(['alarms.stop', context.projectId]); },
                reset() { log.push(['alarms.reset']); },
                getSnapshot: () => items,
                raise(item) { items.push(item); context.events.emit('alarms-status:changed'); },
                setAlarmAck: async (name, userId) => { log.push(['alarm-ack', name, userId]); return true; },
                getAlarmsHistory: async () => [],
                clearAlarms: async () => true
            };
        },
        notificator: () => ({ start: async () => {}, stop: async () => {}, reset() {} }),
        scripts: (context) => ({
            start: async () => {}, stop: async () => {}, reset() {},
            runScript: async (script) => {
                log.push(['run-script', script.name]);
                // a script that writes a tag: through the devices facade of the project worker
                if (script.write) {
                    await context.devices.setTagValue(script.write.tagId, script.write.value);
                }
                return 'ran';
            },
            sysFunctionExist: () => true,
            runSysFunction: async (name) => { log.push(['sys', name]); return null; }
        })
    };
}

async function createCluster(options = {}) {
    const real = !!options.real;
    const memoryHub = real ? null : createHub();
    const control = real ? await _pgControl() : memoryControl();
    const prefix = 'fuxa_test_' + process.pid + '_' + Math.floor(Math.random() * 1e6);
    var defs = JSON.parse(JSON.stringify(options.devices || {}));
    const nodes = new Map();
    const runners = new Map();          // deviceId -> Set<node>
    const overlaps = [];
    const managerLog = [];

    const cluster = {
        control, nodes, overlaps, managerLog,
        definitions: () => defs,
        setDefinitions(next) { defs = JSON.parse(JSON.stringify(next)); },
        started(node, deviceId) {
            const set = runners.get(deviceId) || new Set();
            set.add(node);
            runners.set(deviceId, set);
            if (set.size > 1) {
                overlaps.push([deviceId, Array.from(set)]);
            }
        },
        stopped(node, deviceId) {
            const set = runners.get(deviceId);
            set && set.delete(node);
        },
        runnerOf(deviceId) {
            const set = runners.get(deviceId);
            return set && set.size ? Array.from(set)[0] : null;
        },
        add, remove, kill, until, close
    };

    async function add(name, role, extra = {}) {
        const cfg = scaleModule.config({ scale: Object.assign({
            enabled: true, role, node: name, heartbeatMs: 100, shardLeaseSeconds: 3, commandTimeoutMs: 2000,
            redis: { url: process.env.FUXA_TEST_REDIS, prefix }
        }, extra.scale || {}) }, {});
        const bus = real ? require('../../runtime/scale/bus').create({ config: cfg, logger: quiet })
            : createMemoryBus(memoryHub, cfg);
        const events = new EventEmitter();
        const devices = simulatedDevices(name, cluster, events);
        const views = { values: [], status: [], alarms: 0, emitted: [] };
        const project = {
            getDevices: () => defs,
            getServer: () => null,
            getDevice: (n) => Object.values(defs).find(d => d.name === n),
            getScripts: async () => options.scripts || [],
            readProject: async () => ({ devices: defs, alarms: [], notifications: [], scripts: options.scripts || [] })
        };
        const settings = { scale: cfg, storage: { type: 'postgres' } };
        const runtime = {
            logger: quiet, settings, project, plugins: null, localization: null,
            checkPermission: () => ({ show: true, enabled: true })
        };
        let node = null;
        node = nodeModule.create({
            config: cfg, bus, control, logger: quiet, settings, metrics: null, runtime, project,
            projectSource: async () => ({ id: 1, name: 'plant' }),
            devices, events, tagPermission: devices.tagPermission, hub: extra.hub || null,
            dispatch: (event) => views.values.push(event),
            emitToRunning: (n, data) => {
                views.emitted.push([n, data]);
                if (n === 'device-status') {
                    views.status.push(data);
                }
            },
            alarmsStatusChanged: () => { views.alarms++; },
            holder: {
                create: projectRuntimeModule.create,
                daqFactory: () => ({ init() {}, reset() {}, getNodeValues: async () => [] }),
                managers: simulatedManagers(managerLog),
                getDeviceSecurity: async () => null
            },
            intervals: { shardsMs: 60, coordinatorMs: 60, leaseMs: 60, cacheMs: 60 }
        });
        events.on('device-value:changed', (event) => node.publishLocal(event));
        await node.start();
        const entry = { name, role, node, bus, devices, views, events };
        nodes.set(name, entry);
        return entry;
    }

    /**
     * Clean stop (releases its leases)
     */
    async function remove(name) {
        const entry = nodes.get(name);
        nodes.delete(name);
        await entry.node.stop();
        await entry.bus.close();
    }

    /**
     * A crash: the node stops at once without releasing anything (its rows and leases expire)
     */
    async function kill(name) {
        const entry = nodes.get(name);
        nodes.delete(name);
        const failing = control.failingFor || null;
        if (failing) {
            failing.add(name);      // its last calls fail: nothing released
        } else {
            const orig = { removeNode: control.removeNode, releaseShard: control.releaseShard, releaseProject: control.releaseProject };
            control.removeNode = async (n, ...rest) => (n === name ? undefined : orig.removeNode(n, ...rest));
            control.releaseShard = async (p, s, n) => (n === name ? undefined : orig.releaseShard(p, s, n));
            control.releaseProject = async (p, n) => (n === name ? undefined : orig.releaseProject(p, n));
        }
        await entry.node.stop();
        await entry.bus.close();
    }

    async function until(fn, timeoutMs = 10000, what = 'condition') {
        const end = Date.now() + timeoutMs;
        let last;
        while (Date.now() < end) {
            try {
                last = await fn();
                if (last) {
                    return last;
                }
            } catch (err) {
                last = err;
            }
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error(`timeout waiting for ${what}${last instanceof Error ? ': ' + last.message : ''}`);
    }

    async function close() {
        for (const name of Array.from(nodes.keys())) {
            await remove(name).catch(() => {});
        }
        if (control.failingFor) {
            control.failingFor.clear();
        }
        if (real) {
            await control.teardown();
        }
    }

    return cluster;
}

async function _pgControl() {
    const url = new URL(process.env.FUXA_TEST_PG);
    const schema = 'scale_cluster_' + process.pid + '_' + Math.floor(Math.random() * 1e6);
    const settings = { storage: { type: 'postgres', postgres: {
        host: url.hostname, port: Number(url.port), database: url.pathname.substring(1),
        user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema
    } } };
    const { Client } = require('pg');
    const admin = new Client({ connectionString: process.env.FUXA_TEST_PG });
    await admin.connect();
    await admin.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await admin.end();
    const control = require('../../runtime/scale/control').create({ settings, logger: quiet });
    control.teardown = async () => {
        await control.close();
        const client = new Client({ connectionString: process.env.FUXA_TEST_PG });
        await client.connect();
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await client.end();
    };
    return control;
}

module.exports = { createCluster };
