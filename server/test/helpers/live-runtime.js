'use strict';

/**
 * Test harness for the live channel through the real runtime (runtime/index.js):
 * a real socket.io server, the browser socket.io client, the real './live' module and
 * stubs for the project store, devices, alarms, ... that record their calls.
 * Used by test/integration/runtimeLive.test.js, projectLiveUpdates.test.js and projectRuntimes.test.js.
 * Project runtimes (docs/specs/002-project-runtimes) get devices and DAQ stubs whose calls are recorded
 * with the prefix 'prt<id>.' and whose context is in env.contexts[id].
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const Events = require('../../runtime/events');
const utils = require('../../runtime/utils');

const SECRET = 'live-runtime-fixture';

function loadBrowserClient() {
    const context = {
        WebSocket: require('ws'), setTimeout, clearTimeout, setInterval, clearInterval
    };
    const source = path.join(path.dirname(require.resolve('socket.io')), '../client-dist/socket.io.js');
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    return context.io;
}

/**
 * The events module with every runtime event name also given to observe(name)
 */
function observedEvents(observe) {
    return Object.assign({}, Events, {
        create() {
            const events = Events.create();
            const emit = events.emit.bind(events);
            events.emit = (name, ...args) => {
                observe(name);
                return emit(name, ...args);
            };
            return events;
        }
    });
}

function token(id, groups) {
    return jwt.sign({ id, groups }, SECRET, { expiresIn: '5m' });
}

/**
 * @param {*} options { settings, projects: { name: { id, permission } }, current, leaseStore (high availability),
 *                  scalePing, scaleRetryMs, scaleBus, scaleControl, scaleIntervals, scaleEnv (scaled mode:
 *                  memory bus factory (cfg) => bus, memory control plane, test intervals, environment),
 *                  users, authJwt (merged into their stubs), api (other members of the api object),
 *                  events (called with the name of every runtime event) }
 */
async function createLiveRuntime(options = {}) {
    const env = {
        current: options.current || 'a',
        projects: options.projects || { a: { id: 3, permission: { groups: 4 } } },
        values: {},                 // devices.getDevicesValues()
        status: {},                 // devices.getDevicesStatus()
        alarms: { highhigh: 0, high: 0, low: 0, info: 0, actions: [] },
        calls: [],                  // [name, ...args] of the stubbed runtime calls
        heartbeat: null,            // the heartbeat callback (setInterval)
        externalChange: null,       // prjstorage.onExternalChange callback
        presence: [],               // prjstorage.notifyPresence messages (to the other servers)
        presenceRemote: null,       // prjstorage.onPresence callback (messages of the other servers)
        errors: [],
        warnings: [],
        definitions: {},            // project.readProject(pid) of the project runtimes
        contexts: {},               // project id -> context of its project runtime (devices init)
        runtimeValues: {},          // project id -> devices.getDevicesValues() of its project runtime
        storeKey: 'store-1'         // prjstorage.storeKey(): the project store in use (spec 018)
    };
    const record = (name, result) => (...args) => {
        env.calls.push([name, ...JSON.parse(JSON.stringify(args.filter(arg => typeof arg !== 'function')))]);
        return typeof result === 'function' ? result(...args) : result;
    };
    const resolved = (name) => record(name, () => Promise.resolve());
    const called = (name) => env.calls.filter(call => call[0] === name);

    const init = () => Promise.resolve();
    // devices and DAQ instances of the project runtimes: the context gives the project id
    function devicesInstance() {
        let pid = null;
        const name = (call) => `prt${pid}.${call}`;
        return {
            init(context) { pid = context.projectId; env.contexts[pid] = context; },
            start: (...args) => { env.calls.push([name('devices.start')]); return Promise.resolve(); },
            stop: () => { env.calls.push([name('devices.stop')]); return Promise.resolve(); },
            getDevicesValues: () => env.runtimeValues[pid] || {},
            getDevicesStatus: () => ({}),
            setDeviceValue: (...args) => { env.calls.push([name('devices.setDeviceValue'), ...JSON.parse(JSON.stringify(args.filter(arg => typeof arg !== 'function')))]); },
            browseDevice: () => { env.calls.push([name('devices.browseDevice')]); return Promise.resolve([]); }
        };
    }
    function daqInstance() {
        let pid = null;
        return {
            init(settings, log, context) { pid = context.projectId; },
            reset() {},
            getNodeValues: (...args) => { env.calls.push([`prt${pid}.daqstorage.getNodeValues`, ...args]); return Promise.resolve([[pid]]); }
        };
    }
    const dependencies = {
        bluebird: require('bluebird'), './events': options.events ? observedEvents(options.events) : Events, './utils': utils,
        path, jsonwebtoken: jwt, './localization': { init },
        './project/prjstorage': {
            storeKey: () => env.storeKey,
            pluginStore: () => ({ store: env.storeKey }),
            onExternalChange(fn) { env.externalChange = fn; },
            onPresence(fn) { env.presenceRemote = fn; },
            notifyPresence: async (message) => { env.presence.push(JSON.parse(JSON.stringify(message))); return true; },
            getCurrent: () => ({ project: env.current }),
            getProjectId: async (name) => (env.projects[name] ? env.projects[name].id : null),
            getProjectPermission: async (name) => (env.projects[name] ? env.projects[name].permission : null),
            getSection: async () => [],
            TableType: { DEVICESSECURITY: 'devicesSecurity' }
        },
        './project/external-change': { applyExternalChange: async () => ({ devices: { updated: [], removed: [] }, reset: [] }) },
        './gateway/hub': { create: () => ({ init() {}, notifyChanged() {}, close() {}, closeAll: record('gateway.closeAll') }) },
        './storage/daqstorage': { init, getNodeValues: record('daqstorage.getNodeValues', () => Promise.resolve([])), create: daqInstance },
        './devices/tag-permission': require('../../runtime/devices/tag-permission'),
        './live': require('../../runtime/live'),
        './project-runtime': require('../../runtime/project-runtime'),
        './project-runtime/manager': require('../../runtime/project-runtime/manager'),
        './live/presence': require('../../runtime/live/presence'),
        './metrics': require('../../runtime/metrics'),
        './live/value-dispatcher': require('../../runtime/live/value-dispatcher'),
        './ha': require('../../runtime/ha'),
        // scaled mode: options.scalePing replaces the Redis PING, options.scaleRetryMs the retry period
        './scale': Object.assign({}, require('../../runtime/scale'), {
            create: (o) => require('../../runtime/scale').create(Object.assign({
                ping: options.scalePing, retryMs: options.scaleRetryMs, bus: options.scaleBus,
                control: options.scaleControl ? () => options.scaleControl : undefined,
                intervals: options.scaleIntervals, env: options.scaleEnv || {}
            }, o))
        }),
        './ha/pg-lease': options.leaseStore ? { create: () => options.leaseStore } : require('../../runtime/ha/pg-lease'),
        './project': {
            init, load: resolved('project.load'),
            ProjectDataCmdType: { SetDevice: 'set-device', DelDevice: 'del-device', SetView: 'set-view', DelView: 'del-view' },
            readProject: async (pid) => { env.calls.push(['project.readProject', pid]); return env.definitions[pid] || { devices: {} }; },
            // the open project's definition (scaled mode: env.devices)
            getDevices: () => env.devices || {},
            getServer: () => null,
            getDevice: (name) => Object.values(env.devices || {}).find(d => d.name === name),
            getScripts: async () => []
        },
        './devices': {
            create: devicesInstance,
            init,
            start: resolved('devices.start'),
            stop: resolved('devices.stop'),
            getDevicesValues: record('devices.getDevicesValues', () => env.values),
            getDevicesStatus: record('devices.getDevicesStatus', () => env.status),
            setDeviceValue: record('devices.setDeviceValue'),
            updateDevice: record('devices.updateDevice'),
            removeDevice: record('devices.removeDevice'),
            enableDevice: record('devices.enableDevice'),
            getSupportedProperty: record('devices.getSupportedProperty', () => Promise.resolve({})),
            browseDevice: record('devices.browseDevice', () => Promise.resolve([])),
            browseForDevices: record('devices.browseForDevices', () => Promise.resolve([])),
            readNodeAttribute: record('devices.readNodeAttribute', () => Promise.resolve({})),
            getRequestResult: record('devices.getRequestResult', () => Promise.resolve({})),
            getDeviceTagsResult: record('devices.getDeviceTagsResult', () => Promise.resolve({})),
            // scaled mode (spec 021): the shards this node runs
            setFilter: (fn) => { env.deviceFilter = fn; },
            stopDevice: record('devices.stopDevice', () => Promise.resolve(true)),
            runs: () => false
        },
        './users': Object.assign({ init, reload: resolved('users.reload'), getUserCache: () => undefined }, options.users || {}),
        './scheduler/scheduler-service': {
            init, loadSchedulers: resolved('scheduler.load'), stopAllSchedulers: resolved('scheduler.stop'),
            reconcileProjectSchedulers: resolved('scheduler.reconcile')
        },
        './recipes/recipe-service': { init, cancelRecipe: record('recipes.cancelRecipe') }
    };
    for (const name of ['apikeys', 'scheduler/scheduler-storage', 'recipes/recipe-storage']) {
        dependencies[`./${name}`] = { init };
    }
    dependencies['./plugins'] = {
        init: (settings, logger, store) => record('plugins.init', () => Promise.resolve())(store || null),
        // env.pluginsInstalled: names a sync installs, env.pluginsSyncDelay: ms a sync takes (spec 019)
        syncWithStore: record('plugins.syncWithStore', () => new Promise(resolve => setTimeout(
            () => resolve({ installed: env.pluginsInstalled || [] }), env.pluginsSyncDelay || 0)))
    };
    dependencies['./alarms'] = {
        create: () => ({
            start: init, stop: init, reset() {}, clear() {},
            getAlarmsStatus: record('alarms.getAlarmsStatus', () => Promise.resolve(env.alarms))
        })
    };
    for (const name of ['notificator', 'scripts', 'jobs']) {
        dependencies[`./${name}`] = { create: () => ({ start: init, stop: init, reset() {}, clear() {} }) };
    }

    const httpServer = http.createServer();
    const io = new Server(httpServer, { serveClient: false, transports: ['websocket'] });
    const logger = {
        info() {},
        warn(message) { env.warnings.push(String(message)); },
        error(message) { env.errors.push(String(message)); }
    };
    const settings = Object.assign({ secureEnabled: true, broadcastAll: false, storage: { type: 'sqlite' } }, options.settings || {});
    const filename = path.join(__dirname, '../../runtime/index.js');
    const context = {
        module: { exports: {} }, console,
        setInterval(fn) { env.heartbeat = fn; },
        setTimeout, clearTimeout,
        require(name) {
            assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency: ${name}`);
            return dependencies[name];
        }
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const runtime = context.module.exports;
    runtime.init(io, Object.assign({}, options.api || {}, {
        authJwt: Object.assign({
            secretCode: SECRET,
            decode: (value) => jwt.verify(value, SECRET),
            getGuestToken: () => token('guest', 0),
            haveAdminPermission: (permission) => permission === -1 || permission === 255
        }, options.authJwt || {})
    }), settings, logger, new EventEmitter());
    // barrier: answered after the server handled every packet sent before it
    io.on('connection', socket => socket.on('fixture:barrier', acknowledge => acknowledge()));
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(0, '127.0.0.1', resolve);
    });
    const connect = loadBrowserClient();
    const clients = [];

    /**
     * Connect a client and collect everything it receives in client.received ([event, payload])
     */
    function session(userToken, extraQuery = {}) {
        const url = `http://127.0.0.1:${httpServer.address().port}`;
        const client = connect(url, {
            transports: ['websocket'], reconnection: false, forceNew: true,
            autoConnect: false, timeout: 3000,
            query: Object.assign(userToken ? { token: userToken } : {}, extraQuery)
        });
        client.received = [];
        client.onAny((event, payload) => client.received.push([event, JSON.parse(JSON.stringify(payload === undefined ? null : payload))]));
        clients.push(client);
        return new Promise((resolve, reject) => {
            client.once('connect', () => resolve(client));
            client.once('connect_error', reject);
            client.connect();
        });
    }

    /**
     * Connect and wait for the first project-access
     */
    async function attached(userToken, extraQuery) {
        const client = await session(userToken, extraQuery);
        await waitFor(client, 'project-access');
        return client;
    }

    function waitFor(client, event, predicate = () => true, timeout = 3000) {
        const found = client.received.find(([name, payload]) => name === event && predicate(payload));
        if (found) {
            return Promise.resolve(found[1]);
        }
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                client.offAny(handler);
                reject(new Error(`Timed out waiting for ${event}`));
            }, timeout);
            function handler(name, payload) {
                if (name !== event) {
                    return;
                }
                const message = JSON.parse(JSON.stringify(payload === undefined ? null : payload));
                if (!predicate(message)) {
                    return;
                }
                clearTimeout(timer);
                client.offAny(handler);
                resolve(message);
            }
            client.onAny(handler);
        });
    }

    function barrier(client) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('barrier timed out')), 3000);
            client.emit('fixture:barrier', () => {
                clearTimeout(timer);
                resolve();
            });
        });
    }

    /**
     * Wait until the server sent everything queued for these clients (a barrier round trip each)
     */
    async function settle(...list) {
        await new Promise(resolve => setTimeout(resolve, 20));
        await Promise.all(list.map(barrier));
    }

    function receivedOf(client, event) {
        return client.received.filter(([name]) => name === event).map(([, payload]) => payload);
    }

    async function close() {
        if (runtime.ha) {
            await runtime.ha.stop();        // the lease timer
        }
        clients.forEach(client => client.close());
        runtime.live && runtime.live.close();
        io.close();
        await new Promise(resolve => httpServer.close(resolve));
    }

    return { runtime, io, env, settings, session, attached, waitFor, barrier, settle, receivedOf, called, close };
}

module.exports = { createLiveRuntime, loadBrowserClient, token, SECRET };
