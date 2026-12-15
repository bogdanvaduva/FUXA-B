'use strict';

/**
 * Project runtimes run their own alarms, notifications and scripts (spec 021 TASK-011, design §3.1).
 * Unit part with fake managers; AC 1 with the real alarms manager on a SQLite store of two projects.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const projectRuntime = require('../../runtime/project-runtime');
const alarms = require('../../runtime/alarms');
const alarmstorage = require('../../runtime/alarms/alarmstorage');
const prjstorage = require('../../runtime/project/prjstorage');

const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

function fakeManagers(record) {
    const make = (key) => (context) => {
        const manager = {
            context,
            async start() { record.push(`${key}.start`); },
            async stop() { record.push(`${key}.stop`); },
            reset() { record.push(`${key}.reset`); }
        };
        return manager;
    };
    return { alarms: make('alarms'), notificator: make('notificator'), scripts: make('scripts') };
}

function devicesFactory(record, values) {
    return function () {
        let ctx = null;
        return {
            init(context) { ctx = context; },
            async start() { record.push('devices.start'); },
            async stop() { record.push('devices.stop'); },
            getDeviceIdFromTag: (tagId) => (values[tagId] ? 'dev-b' : null),
            getDeviceValue: (deviceId, tagId) => (values[tagId] ? { value: values[tagId].value, ts: values[tagId].ts } : null),
            setDeviceValue() {},
            get context() { return ctx; }
        };
    };
}

function create(options) {
    return projectRuntime.create(Object.assign({
        project: { id: 7, name: 'b' },
        runtime: {
            logger: quietLogger, settings: { storage: { type: 'sqlite' }, alarms: {} },
            checkPermission: () => ({ show: true, enabled: true }), localization: { translate: (k) => k }
        },
        getDeviceSecurity: async () => null,
        daqFactory: () => ({ init() {}, reset() {} }),
        sendValues() {},
        sendStatus() {}
    }, options));
}

describe('Project runtime managers (spec 021 TASK-011)', function () {
    this.timeout(20000);

    it('starts alarms, notifications and scripts after the devices and stops them before (AC 3)', async () => {
        const record = [];
        const stores = [];
        const sent = { status: [], console: [], command: [] };
        let definition = { devices: {}, alarms: [{ name: 'a1' }], notifications: [{ id: 'n1' }], scripts: [{ id: 's1' }] };
        const prt = create({
            readProject: async () => definition,
            devicesFactory: devicesFactory(record, {}),
            managers: fakeManagers(record),
            alarmStoreOf: (pid) => { stores.push(pid); return { pid }; },
            sendAlarmsStatus: (pid) => sent.status.push(pid),
            sendScriptConsole: (pid, output) => sent.console.push([pid, output]),
            sendScriptCommand: (pid, command) => sent.command.push([pid, command])
        });
        await prt.start();
        assert.deepStrictEqual(record, ['devices.start', 'alarms.start', 'notificator.start', 'scripts.start']);
        assert.deepStrictEqual(stores, [7]);

        const ctx = prt.alarmsMgr.context;
        assert.deepStrictEqual(ctx.alarmStore, { pid: 7 });
        assert.deepStrictEqual(await ctx.project.getAlarms(), [{ name: 'a1' }]);
        assert.deepStrictEqual(await ctx.project.getNotifications(), [{ id: 'n1' }]);
        assert.deepStrictEqual(await ctx.project.getScripts(), [{ id: 's1' }]);
        assert.strictEqual(ctx.alarmsMgr, prt.alarmsMgr);
        assert.strictEqual(ctx.scriptsMgr, prt.scriptsMgr);
        assert.strictEqual(ctx.notificatorMgr, prt.notificatorMgr);
        assert.deepStrictEqual(ctx.checkPermission(1, {}), { show: true, enabled: true });
        assert.strictEqual(ctx.localization.translate('x'), 'x');

        // alarm status, console output and script commands go to the project's room (AC 2)
        ctx.events.emit('alarms-status:changed');
        ctx.events.emit('script-console', { msg: 'hi' });
        ctx.scriptSendCommand({ command: 'setView', params: ['v1'] });
        assert.deepStrictEqual(sent.status, [7]);
        assert.deepStrictEqual(sent.console, [[7, { msg: 'hi' }]]);
        assert.deepStrictEqual(sent.command, [[7, { command: 'setView', params: ['v1'] }]]);

        // a reload resets only the managers whose definitions changed
        record.length = 0;
        definition = Object.assign({}, definition, { scripts: [{ id: 's2' }] });
        await prt.reload();
        assert.deepStrictEqual(record, ['devices.stop', 'devices.start', 'scripts.reset']);

        record.length = 0;
        await prt.stop();
        assert.deepStrictEqual(record, ['scripts.stop', 'notificator.stop', 'alarms.stop', 'devices.stop']);
        assert.strictEqual(prt.alarmsMgr, null);
    });

    it('a manager that fails to start: the others start, the state is error, a reload starts them again (design §3.1)', async () => {
        const record = [];
        const errors = [];
        const managers = fakeManagers(record);
        let smtpDown = true;
        managers.notificator = () => ({
            start: async () => {
                if (smtpDown) {
                    throw new Error('smtp');
                }
                record.push('notificator.start');
            },
            stop: async () => { record.push('notificator.stop'); }
        });
        const prt = create({
            runtime: { logger: Object.assign({}, quietLogger, { error: (m) => errors.push(m) }), settings: {} },
            readProject: async () => ({ devices: {} }),
            devicesFactory: devicesFactory(record, {}),
            managers
        });
        await prt.start();
        assert.deepStrictEqual(record, ['devices.start', 'alarms.start', 'scripts.start']);
        assert.strictEqual(prt.info().state, 'error');
        assert.strictEqual(prt.info().error, 'notificator: smtp');
        assert.ok(errors.some(m => /start failed: notificator: smtp/.test(m)), errors.join('\n'));

        smtpDown = false;
        record.length = 0;
        await prt.reload();
        assert.strictEqual(prt.info().state, 'running');
        assert.deepStrictEqual(record, ['devices.stop', 'devices.start', 'scripts.stop', 'notificator.stop', 'alarms.stop',
            'alarms.start', 'notificator.start', 'scripts.start']);
        await prt.stop();
    });

    it('without manager factories runs the devices only (phase 3 behaviour)', async () => {
        const record = [];
        const prt = create({ readProject: async () => ({ devices: {} }), devicesFactory: devicesFactory(record, {}) });
        await prt.start();
        assert.strictEqual(prt.alarmsMgr, null);
        await prt.stop();
        assert.deepStrictEqual(record, ['devices.start', 'devices.stop']);
    });

    describe('real alarms manager on a store of two projects (AC 1)', () => {
        let workDir;

        beforeEach(() => {
            workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-prt-alarms-'));
        });

        afterEach(async () => {
            await alarmstorage.close();
            await new Promise(resolve => setTimeout(resolve, 60));
            try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
        });

        it("B's alarm activates, is stored under B and runs B's action; A untouched", async () => {
            await alarmstorage.init({ workDir }, quietLogger);
            await prjstorage.setDefault();
            const pa = await prjstorage.getProjectId('');
            await prjstorage.switchTo({ workDir, storage: { type: 'sqlite', project: 'pb' } }, { empty: true });
            const pb = await prjstorage.getProjectId('pb');
            await prjstorage.switchTo({ workDir, storage: { type: 'sqlite' } }, { use: true });

            const values = { 'tb': { value: 10, ts: Date.now() } };
            const ran = [];
            const statusSent = [];
            const record = [];
            const definition = {
                devices: { 'dev-b': { id: 'dev-b', name: 'B', tags: { tb: { id: 'tb' } } } },
                alarms: [{
                    name: 'hot-b', property: { variableId: 'tb' },
                    highhigh: { enabled: true, checkdelay: 1, timedelay: 0, min: 90, max: 100, ackmode: 'float', text: 'hot', group: 'g' },
                    actions: { enabled: true, values: [{ checkdelay: 1, timedelay: 0, min: 90, max: 100, type: 'runScript', actparam: 'script-b' }] }
                }]
            };
            const prt = projectRuntime.create({
                project: { id: pb, name: 'pb' },
                runtime: {
                    logger: quietLogger, settings: { workDir, storage: { type: 'sqlite' }, alarms: {} },
                    checkPermission: () => ({ show: true, enabled: true })
                },
                readProject: async () => definition,
                getDeviceSecurity: async () => null,
                devicesFactory: devicesFactory(record, values),
                daqFactory: () => ({ init() {}, reset() {} }),
                sendValues() {},
                sendStatus() {},
                managers: {
                    alarms: alarms.create,
                    scripts: () => ({ start: async () => {}, stop: async () => {}, runScript: (s) => ran.push(s.id) })
                },
                alarmStoreOf: (pid) => alarms.storeOf(pid),
                sendAlarmsStatus: (pid) => statusSent.push(pid)
            });
            await prt.start();
            assert.strictEqual(prt.isRunning(), true);

            values.tb = { value: 95, ts: Date.now() };
            prt.devices.context.events.emit('device-value:changed', { id: 'dev-b', values: { tb: { id: 'tb', value: 95 } } });
            const deadline = Date.now() + 8000;
            let state = [];
            while (Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 250));
                state = await alarmstorage.forProject(pb).getAlarms();
                if (state.some(r => r.nametype === 'hot-b^~^highhigh') && ran.length) {
                    break;
                }
            }
            // spec 021 TASK-019: the snapshot a worker publishes gives the front the manager's own answers
            const allowed = () => ({ show: true, enabled: true });
            const json = (v) => JSON.parse(JSON.stringify(v));      // as the bus carries it
            try {
                const snap = json(prt.alarmsMgr.getSnapshot());
                assert.deepStrictEqual(json(alarms.snapshotView.values(snap, null, -1, allowed)), json(prt.alarmsMgr.getAlarmsValues(null, -1)));
                assert.deepStrictEqual(alarms.snapshotView.status(snap, -1, allowed), await prt.alarmsMgr.getAlarmsStatus(-1));
            } finally {
                await prt.stop();
            }

            assert.ok(state.some(r => r.nametype === 'hot-b^~^highhigh'), JSON.stringify(state));
            assert.deepStrictEqual(ran, ['script-b']);
            assert.ok(statusSent.length > 0 && statusSent.every(pid => pid === pb));
            assert.deepStrictEqual(await alarmstorage.forProject(pa).getAlarms(), []);
            assert.deepStrictEqual(await alarmstorage.getAlarms(), []);
        });
    });
});
