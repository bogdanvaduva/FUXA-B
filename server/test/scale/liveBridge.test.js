'use strict';

// spec 021 TASK-019: live bridge, bus alarms and scripts facades, run-script (design §4.6)

const assert = require('node:assert/strict');
const EventEmitter = require('events');
const { createHub, createMemoryBus } = require('../helpers/memory-bus');
const bridgeModule = require('../../runtime/scale/live-bridge');
const busAlarms = require('../../runtime/scale/bus-alarms');
const commandsModule = require('../../runtime/scale/commands');
const alarmsModule = require('../../runtime/alarms');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, ms = 3000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (check()) {
            return;
        }
        await wait(10);
    }
    assert.fail('condition not met in time');
}
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

// permission: a resource { groups } is shown to the users of those groups, -1 is admin
const checkPermission = (permission, resource) => {
    const ok = permission === -1 || !resource || !resource.groups || (resource.groups & permission) !== 0;
    return { show: ok, enabled: ok };
};

const snapshot = [
    { name: 'a1^~^high', type: 'high', ontime: 1, status: 'N', text: 'Hot', group: 'G1', toack: 1, value: 5, variableId: 't1', permission: null, statusPermission: null, action: null },
    { name: 'a2^~^low', type: 'low', ontime: 2, status: 'N', text: 'Secret', group: 'G2', toack: 1, value: 1, variableId: 't2', permission: { groups: 8 }, statusPermission: { groups: 8 }, action: null },
    { name: 'v^~^action', type: 'action', ontime: 3, status: 'N', permission: null, action: { type: 'setView', params: 'v2' } }
];

describe('Live bridge and the bus alarms facade (spec 021 TASK-019)', () => {
    let hub;
    let workerBus;
    let frontA;
    let frontB;

    beforeEach(() => {
        hub = createHub();
        workerBus = createMemoryBus(hub, { node: 'w1' });
        frontA = createMemoryBus(hub, { node: 'fa' });
        frontB = createMemoryBus(hub, { node: 'fb' });
    });

    afterEach(async () => {
        await workerBus.close();
        await frontA.close();
        await frontB.close();
    });

    function front(bus) {
        const seen = [];
        const bridge = bridgeModule.createFront({
            bus, logger: quiet,
            onDeviceStatus: (pid, data) => seen.push(['status', pid, data]),
            onAlarms: (pid, data) => seen.push(['alarms', pid, data.length]),
            onScriptConsole: (pid, data) => seen.push(['console', pid, data]),
            onScriptCommand: (pid, data) => seen.push(['command', pid, data])
        });
        return { bridge, seen };
    }

    it('AC 1: device status, alarms, script console and $setView of a worker reach the views on the fronts, per project', async () => {
        const events = new EventEmitter();
        const worker = bridgeModule.createWorker({ bus: workerBus, logger: quiet, alarmsOf: () => ({ getSnapshot: () => snapshot }) });
        const detach = worker.attach(1, events);
        const a = front(frontA);
        const b = front(frontB);
        await a.bridge.follow(1);
        await b.bridge.follow(2);
        events.emit('device-status:changed', { id: 'd1', status: 'connect-ok' });
        events.emit('alarms-status:changed');
        events.emit('script-console', { msg: 'hi', type: 'log' });
        await worker.publishScriptCommand(1, { command: 'SETVIEW', params: ['v2', false] });
        await until(() => a.seen.length === 4);
        assert.deepEqual(a.seen, [
            ['status', 1, { id: 'd1', status: 'connect-ok' }],
            ['alarms', 1, 3],
            ['console', 1, { msg: 'hi', type: 'log' }],
            ['command', 1, { command: 'SETVIEW', params: ['v2', false] }]
        ]);
        await wait(30);
        assert.deepEqual(b.seen, [], 'project 2 gets nothing of project 1');
        // a front that follows later gets the last alarms snapshot at once
        await b.bridge.follow(1);
        assert.deepEqual(b.seen, [['alarms', 1, 3]]);
        detach();
        events.emit('script-console', { msg: 'after' });
        await wait(30);
        assert.equal(a.seen.length, 4);
        a.bridge.close();
        b.bridge.close();
    });

    it('the alarms facade filters the snapshot per user as the manager does', async () => {
        const alarms = busAlarms.createAlarms({ bus: frontA, projectId: 1, holderOf: () => 'w1', checkPermission });
        alarms.setSnapshot(snapshot);
        assert.deepEqual(alarms.getAlarmsValues(null, -1).map(a => a.name), ['a1^~^high', 'a2^~^low']);
        assert.deepEqual(alarms.getAlarmsValues(null, 4).map(a => a.name), ['a1^~^high']);
        assert.deepEqual(alarms.getAlarmsValues({ group: 'g2' }, -1).map(a => a.name), ['a2^~^low']);
        assert.deepEqual(await alarms.getAlarmsStatus(4), { highhigh: 0, high: 1, low: 0, info: 0, actions: [{ type: 'setView', params: 'v2' }] });
        assert.deepEqual(await alarms.getAlarmsStatus(8), { highhigh: 0, high: 1, low: 1, info: 0, actions: [{ type: 'setView', params: 'v2' }] });
        assert.match(alarms.getAlarmsString('high'), /high - Hot - N - G1/);
    });

    it('AC 2: acknowledgement, clear, history and run script from a front run on the worker', async () => {
        const calls = [];
        const tagContext = [];
        const managers = {
            alarmsMgr: {
                setAlarmAck: async (name, userId, permission) => { calls.push(['ack', name, userId, permission]); return true; },
                getAlarmsHistory: async (query, permission) => [{ query, permission }],
                clearAlarms: async (all) => { calls.push(['clear', all]); },
                reset: () => calls.push(['reset'])
            },
            scriptsMgr: {
                runScript: async (script) => { calls.push(['run', script.id]); return 'ran ' + script.id; },
                sysFunctionExist: (name) => name === '$getTag',
                runSysFunction: async (name, params) => ({ name, params })
            },
            tagPermission: { runAsUser: (user, fn) => { tagContext.push(user); return fn(); } }
        };
        const commands = commandsModule.create({ bus: workerBus, logger: quiet, devicesOf: () => null });
        busAlarms.registerHandlers(commands, (pid) => (pid === 1 ? managers : null));
        await commands.start();
        const alarms = busAlarms.createAlarms({ bus: frontA, projectId: 1, holderOf: () => 'w1', checkPermission });
        assert.equal(await alarms.setAlarmAck('a1^~^high', 'op', 4), true);
        assert.deepEqual(await alarms.getAlarmsHistory({ start: 1, end: 2 }, 4), [{ query: { start: 1, end: 2 }, permission: 4 }]);
        assert.equal(await alarms.clearAlarms(true), true);
        const scripts = busAlarms.createScripts({
            bus: frontA, projectId: 1, holderOf: () => 'w1', getScripts: () => [{ id: 's1', permission: 8 }],
            tagPermission: { getCurrentContext: () => ({ permission: 8 }) }
        });
        assert.equal(scripts.isAuthorised({ id: 's1' }, 8), true);
        assert.equal(scripts.isAuthorised({ id: 's1' }, 4), false);
        assert.equal(scripts.isAuthorised({ id: 's1' }, -1), true);
        assert.equal(await scripts.runScript({ id: 's1' }), 'ran s1');
        assert.equal(scripts.sysFunctionExist('$getTag'), true);
        assert.equal(scripts.sysFunctionExist('nope'), false);
        assert.deepEqual(await scripts.runSysFunction('$getTag', ['t1']), { name: '$getTag', params: ['t1'] });
        assert.deepEqual(calls, [['ack', 'a1^~^high', 'op', 4], ['clear', true], ['reset'], ['run', 's1']]);
        assert.deepEqual(tagContext, [8, 8], 'the scripts run in the user context of the front');
        const elsewhere = busAlarms.createAlarms({ bus: frontA, projectId: 2, holderOf: () => 'w1', checkPermission });
        await assert.rejects(elsewhere.setAlarmAck('x', 'op', 4), (err) => err.code === 'no-owner');
        const nobody = busAlarms.createAlarms({ bus: frontA, projectId: 1, holderOf: () => null, checkPermission });
        await assert.rejects(nobody.clearAlarms(true), (err) => err.code === 'no-owner');
        commands.stop();
    });

    it('the alarms manager gives the snapshot views the same as its own answers', () => {
        // a snapshot made of manager-shaped items gives the same values as the manager's own formatting
        const values = alarmsModule.snapshotView.values(snapshot, null, -1, checkPermission);
        assert.deepEqual(Object.keys(values[0]).sort(), ['acktime', 'bkcolor', 'color', 'group', 'name', 'offtime', 'ontime', 'status', 'text', 'toack', 'type', 'value']);
        assert.equal(alarmsModule.filterAlarm('high', 'x', 'g', 't9', { tagIds: ['t1'] }), false);
    });
});
