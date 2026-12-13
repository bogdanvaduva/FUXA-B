/**
 * TASK-002 of docs/specs/002-project-runtimes: ProjectRuntime
 */
'use strict';

const assert = require('assert');
const projectRuntime = require('../../runtime/project-runtime');

const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

function fakeDevicesFactory(record) {
    return function () {
        let ctx = null;
        const manager = {
            init(context) { ctx = context; record.contexts.push(context); },
            async start() {
                record.starts.push(Object.keys(ctx.project.getDevices()));
            },
            async stop() { record.stops++; },
            get context() { return ctx; }
        };
        record.managers.push(manager);
        return manager;
    };
}

function fakeDaqFactory(record) {
    return function () {
        return {
            init(settings) { record.daqSettings.push(settings); },
            reset() { record.daqResets++; }
        };
    };
}

function setup(overrides = {}) {
    const record = { contexts: [], starts: [], stops: 0, managers: [], daqSettings: [], daqResets: 0, values: [], status: [] };
    let definition = overrides.definition || { devices: { d1: { id: 'd1', name: 'D1', enabled: true } } };
    const prt = projectRuntime.create({
        project: { id: 4, name: 'b' },
        runtime: {
            logger: quietLogger,
            settings: { daqEnabled: true, storage: { type: 'sqlite', project: 'default' } },
            plugins: { manager: {} },
            gatewayHub: { hub: true }
        },
        readProject: overrides.readProject || (async (pid) => { record.readPid = pid; return definition; }),
        getDeviceSecurity: async (name, pid) => ({ name, pid }),
        devicesFactory: fakeDevicesFactory(record),
        daqFactory: fakeDaqFactory(record),
        sendValues: (pid, event) => record.values.push([pid, event]),
        sendStatus: (pid, event) => record.status.push([pid, event])
    });
    return { prt, record, setDefinition: (def) => { definition = def; } };
}

describe('ProjectRuntime (002 TASK-002)', function () {

    it('starts the devices of its project with a context of that project', async function () {
        const { prt, record } = setup();
        await prt.start();
        assert.strictEqual(record.readPid, 4);
        assert.deepStrictEqual(record.starts, [['d1']]);
        const ctx = record.contexts[0];
        assert.strictEqual(ctx.projectId, 4);
        assert.strictEqual(ctx.settings.storage.project, 'b');
        assert.strictEqual(ctx.settings.storage.type, 'sqlite');
        assert.strictEqual(ctx.settings.daqEnabled, true);
        assert.deepStrictEqual(ctx.gatewayHub, { hub: true });
        assert.strictEqual(record.daqSettings[0].storage.project, 'b');
        assert.deepStrictEqual(prt.info(), { id: 4, name: 'b', state: 'running', devices: 1, error: null });
        assert.strictEqual(prt.isRunning(), true);
    });

    it('reads the device security of its own project', async function () {
        const { prt, record } = setup();
        await prt.start();
        const result = await record.contexts[0].project.getDeviceProperty({ query: 'security', name: 'd1' });
        assert.deepStrictEqual(result, { name: 'd1', pid: 4 });
    });

    it('forwards values and status of its devices with its project id', async function () {
        const { prt, record } = setup();
        await prt.start();
        const event = { id: 'd1', values: { t1: { id: 't1', value: 3 } } };
        record.contexts[0].events.emit('device-value:changed', event);
        record.contexts[0].events.emit('device-status:changed', { id: 'd1', status: 'connect-ok' });
        assert.deepStrictEqual(record.values, [[4, event]]);
        assert.deepStrictEqual(record.status, [[4, { id: 'd1', status: 'connect-ok' }]]);
    });

    it('reports a failed start as the error state and does not reject', async function () {
        const { prt } = setup({ readProject: async () => { throw new Error('store down'); } });
        await prt.start();
        assert.strictEqual(prt.info().state, 'error');
        assert.strictEqual(prt.info().error, 'store down');
        assert.strictEqual(prt.isRunning(), false);
    });

    it('recovers on reload after a start that failed before reading the project', async function () {
        let fail = true;
        const { prt, record } = setup({
            readProject: async () => {
                if (fail) {
                    throw new Error('store down');
                }
                return { devices: { d1: { id: 'd1', name: 'D1' } } };
            }
        });
        await prt.start();
        assert.strictEqual(prt.info().state, 'error');
        fail = false;
        await prt.reload();
        assert.deepStrictEqual(prt.info(), { id: 4, name: 'b', state: 'running', devices: 1, error: null });
        assert.deepStrictEqual(record.starts, [['d1']]);
        assert.strictEqual(record.contexts.length, 1);
        assert.strictEqual(record.contexts[0].project.getDevice('D1').id, 'd1');
    });

    it('reloads the devices with the new definition', async function () {
        const { prt, record, setDefinition } = setup();
        await prt.start();
        setDefinition({ devices: { d1: { id: 'd1' }, d2: { id: 'd2' } } });
        await prt.reload();
        assert.strictEqual(record.stops, 1);
        assert.deepStrictEqual(record.starts, [['d1'], ['d1', 'd2']]);
        assert.strictEqual(prt.info().devices, 2);
    });

    it('stops its devices and does not reload once stopped', async function () {
        const { prt, record } = setup();
        await prt.start();
        await prt.stop();
        assert.strictEqual(prt.info().state, 'stopped');
        assert.strictEqual(record.stops, 1);
        assert.strictEqual(record.daqResets, 1);
        await prt.reload();
        assert.strictEqual(record.starts.length, 1);
    });

    it('works with the real devices factory', async function () {
        const devicesModule = require('../../runtime/devices');
        const record = { contexts: [], starts: [], stops: 0, managers: [], daqSettings: [], daqResets: 0 };
        const prt = projectRuntime.create({
            project: { id: 7, name: 'c' },
            runtime: { logger: quietLogger, settings: { daqEnabled: false, storage: {} }, plugins: { manager: {} } },
            readProject: async () => ({ devices: {} }),
            devicesFactory: devicesModule.create,
            daqFactory: fakeDaqFactory(record),       // the real one opens SQLite files (runtimeFactories.test.js)
            sendValues: () => {}
        });
        await prt.start();
        assert.strictEqual(prt.info().state, 'running');
        assert.notStrictEqual(prt.devices, devicesModule);
        assert.deepStrictEqual(prt.devices.getDevicesValues(), {});
        await prt.stop();
        assert.strictEqual(prt.info().state, 'stopped');
    });
});
