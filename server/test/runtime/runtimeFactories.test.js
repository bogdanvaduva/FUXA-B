/**
 * TASK-001 of docs/specs/002-project-runtimes: the devices manager and the DAQ storage are factories,
 * so every running project has its own instance; the gateway proxy uses the project of its context.
 */
'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const Module = require('module');

const logger = { info() {}, warn() {}, error() {}, debug() {} };

describe('Project runtime factories (002 TASK-001)', function () {

    describe('devices.create()', function () {
        let devicesModule;
        let originalLoad;
        const managerPath = require.resolve('../../runtime/devices');

        beforeEach(function () {
            delete require.cache[managerPath];
            originalLoad = Module._load;
            // a fake driver per device, to count what each manager created
            const fakeDevice = {
                create(device) {
                    return {
                        start() {}, stop() { return Promise.resolve(); }, load() {},
                        bindGetProperty() {}, bindUpdateConnectionStatus() {},
                        getStatus() { return 'ok'; }, getValues() { return { [device.id + '-t']: { id: device.id + '-t', value: 1 } }; },
                        name: device.name
                    };
                },
                isInternal() { return false; }
            };
            Module._load = function (request, parent) {
                if (request === './device' && parent && parent.filename === managerPath) {
                    return fakeDevice;
                }
                return originalLoad.apply(this, arguments);
            };
            devicesModule = require('../../runtime/devices');
        });

        afterEach(function () {
            Module._load = originalLoad;
            delete require.cache[managerPath];
        });

        function context(devs) {
            return {
                logger, events: new EventEmitter(), settings: { daqEnabled: false },
                daqStorage: { reset() {} },
                project: { getDevices: () => devs, getServer: () => null, getDeviceProperty() {} }
            };
        }

        it('keeps the device list of each instance apart', async function () {
            const other = devicesModule.create();
            assert.notStrictEqual(other, devicesModule);
            devicesModule.init(context({ a: { id: 'a', name: 'A', enabled: true } }));
            other.init(context({ b: { id: 'b', name: 'B', enabled: true }, c: { id: 'c', name: 'C', enabled: true } }));
            await devicesModule.start();
            await other.start();
            assert.deepStrictEqual(Object.keys(devicesModule.getDevicesStatus()), ['a']);
            assert.deepStrictEqual(Object.keys(other.getDevicesStatus()).sort(), ['b', 'c']);
        });

        it('keeps the module export usable as the open project instance', function () {
            assert.strictEqual(typeof devicesModule.start, 'function');
            assert.strictEqual(typeof devicesModule.create, 'function');
            assert.strictEqual(typeof devicesModule.create().create, 'undefined');
        });
    });

    describe('daqstorage.create()', function () {
        let originalLoad;
        const daqPath = require.resolve('../../runtime/storage/daqstorage');

        // SQLite stubs: nothing is opened, so no file outlives the test
        beforeEach(function () {
            delete require.cache[daqPath];
            originalLoad = Module._load;
            const sqlite = {
                create: (settings, log, id) => ({ id, setCall: () => () => {}, close() {}, query() {}, getDaqMap: () => ({}) }),
                checkRetention() {}
            };
            const current = { create: () => ({ getValuesByDeviceId() {} }) };
            Module._load = function (request, parent) {
                if (parent && parent.filename === daqPath) {
                    if (request === './sqlite') {
                        return sqlite;
                    }
                    if (request === './sqlite/currentstorage') {
                        return current;
                    }
                }
                return originalLoad.apply(this, arguments);
            };
        });

        afterEach(function () {
            Module._load = originalLoad;
            delete require.cache[daqPath];
        });

        it('keeps the DAQ nodes of each instance apart', function () {
            const daqstorage = require('../../runtime/storage/daqstorage');
            const a = daqstorage.create();
            const b = daqstorage.create();
            const settingsOf = (project) => ({ dbDir: '/nonexistent', daqstore: { type: 'SQlite' }, storage: { project: project } });
            const runtimeOf = () => ({ project: { getDevices: () => ({}) } });
            a.init(settingsOf('default'), logger, runtimeOf());
            b.init(settingsOf('line2'), logger, runtimeOf());
            a.reset();
            b.reset();
            a.addDaqNode('dev-a', () => ({}));
            assert.strictEqual(a.getSqlNodes().filter(node => node.id === 'dev-a').length, 1);
            assert.strictEqual(b.getSqlNodes().filter(node => node.id === 'dev-a').length, 0);
        });
    });

    describe('gateway proxy project', function () {
        const GatewayProxy = require('../../runtime/devices/gatewayproxy');

        function hubStub() {
            const calls = { subscribe: [], active: 0 };
            return {
                calls,
                isConnected: () => true,
                getActiveProjectId: async () => { calls.active++; return 1; },
                subscribe: (pid, did) => { calls.subscribe.push([pid, did]); return () => {}; },
                getEntry: () => null
            };
        }

        it('subscribes to the project of its project runtime', async function () {
            const hub = hubStub();
            const proxy = GatewayProxy.create({ id: 'd1', name: 'D1', gateway: 'gw1', tags: {} }, logger, new EventEmitter(), null,
                { gatewayHub: hub, projectId: 4, settings: {}, logger });
            await proxy.connect();
            assert.deepStrictEqual(hub.calls.subscribe, [[4, 'd1']]);
            assert.strictEqual(hub.calls.active, 0);
        });

        it('subscribes to the open project without a project runtime', async function () {
            const hub = hubStub();
            const proxy = GatewayProxy.create({ id: 'd1', name: 'D1', gateway: 'gw1', tags: {} }, logger, new EventEmitter(), null,
                { gatewayHub: hub, settings: {}, logger });
            await proxy.connect();
            assert.deepStrictEqual(hub.calls.subscribe, [[1, 'd1']]);
        });
    });
});
