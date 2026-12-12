'use strict';

/**
 * Test harness for the live channel through the real runtime (runtime/index.js):
 * a real socket.io server, the browser socket.io client, the real './live' module and
 * stubs for the project store, devices, alarms, ... that record their calls.
 * Used by test/integration/runtimeLive.test.js and projectLiveUpdates.test.js.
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

function token(id, groups) {
    return jwt.sign({ id, groups }, SECRET, { expiresIn: '5m' });
}

/**
 * @param {*} options { settings, projects: { name: { id, permission } }, current }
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
        errors: [],
        warnings: []
    };
    const record = (name, result) => (...args) => {
        env.calls.push([name, ...JSON.parse(JSON.stringify(args.filter(arg => typeof arg !== 'function')))]);
        return typeof result === 'function' ? result(...args) : result;
    };
    const resolved = (name) => record(name, () => Promise.resolve());
    const called = (name) => env.calls.filter(call => call[0] === name);

    const init = () => Promise.resolve();
    const dependencies = {
        bluebird: require('bluebird'), './events': Events, './utils': utils,
        path, jsonwebtoken: jwt, './localization': { init },
        './project/prjstorage': {
            onExternalChange(fn) { env.externalChange = fn; },
            getCurrent: () => ({ project: env.current }),
            getProjectId: async (name) => (env.projects[name] ? env.projects[name].id : null),
            getProjectPermission: async (name) => (env.projects[name] ? env.projects[name].permission : null)
        },
        './project/external-change': { applyExternalChange: async () => ({ devices: { updated: [], removed: [] }, reset: [] }) },
        './gateway/hub': { create: () => ({ init() {}, notifyChanged() {}, close() {} }) },
        './storage/daqstorage': { init, getNodeValues: record('daqstorage.getNodeValues', () => Promise.resolve([])) },
        './live': require('../../runtime/live'),
        './project': { init, load: resolved('project.load'), ProjectDataCmdType: {} },
        './devices': {
            init,
            start: resolved('devices.start'),
            stop: resolved('devices.stop'),
            getDevicesValues: record('devices.getDevicesValues', () => env.values),
            getDevicesStatus: record('devices.getDevicesStatus', () => env.status),
            setDeviceValue: record('devices.setDeviceValue'),
            enableDevice: record('devices.enableDevice'),
            getSupportedProperty: record('devices.getSupportedProperty', () => Promise.resolve({})),
            browseDevice: record('devices.browseDevice', () => Promise.resolve([])),
            browseForDevices: record('devices.browseForDevices', () => Promise.resolve([])),
            readNodeAttribute: record('devices.readNodeAttribute', () => Promise.resolve({})),
            getRequestResult: record('devices.getRequestResult', () => Promise.resolve({})),
            getDeviceTagsResult: record('devices.getDeviceTagsResult', () => Promise.resolve({}))
        },
        './users': { init, reload: resolved('users.reload'), getUserCache: () => undefined },
        './scheduler/scheduler-service': {
            init, loadSchedulers: resolved('scheduler.load'), stopAllSchedulers: resolved('scheduler.stop'),
            reconcileProjectSchedulers: resolved('scheduler.reconcile')
        },
        './recipes/recipe-service': { init, cancelRecipe: record('recipes.cancelRecipe') }
    };
    for (const name of ['apikeys', 'plugins', 'scheduler/scheduler-storage', 'recipes/recipe-storage']) {
        dependencies[`./${name}`] = { init };
    }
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
    runtime.init(io, {
        authJwt: {
            secretCode: SECRET,
            getGuestToken: () => token('guest', 0),
            haveAdminPermission: (permission) => permission === -1 || permission === 255
        }
    }, settings, logger, new EventEmitter());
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
    function session(userToken) {
        const url = `http://127.0.0.1:${httpServer.address().port}`;
        const client = connect(url, {
            transports: ['websocket'], reconnection: false, forceNew: true,
            autoConnect: false, timeout: 3000,
            query: userToken ? { token: userToken } : {}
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
    async function attached(userToken) {
        const client = await session(userToken);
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
        clients.forEach(client => client.close());
        runtime.live && runtime.live.close();
        io.close();
        await new Promise(resolve => httpServer.close(resolve));
    }

    return { runtime, io, env, settings, session, attached, waitFor, barrier, settle, receivedOf, called, close };
}

module.exports = { createLiveRuntime, loadBrowserClient, token, SECRET };
