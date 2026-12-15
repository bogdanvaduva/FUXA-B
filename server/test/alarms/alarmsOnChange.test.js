'use strict';

// TASK-006 (docs/specs/021-horizontal-scaling): alarms checked on change give the same states, history
// writes and actions as the full scan of every alarm at every tick (AC-5).
// The reference run marks every alarm tag as changed at every tick, which checks every alarm as before.

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const sinon = require('sinon');
const alarms = require('../../runtime/alarms');
const storage = require('../../runtime/alarms/alarmstorage');

const T0 = 1700000000000;

const DEFINITIONS = [
    {
        name: 'delayed', property: { variableId: 'tA' },
        highhigh: { enabled: true, min: 90, max: 100, checkdelay: 1, timedelay: 2, ackmode: 'ackactive', text: 'A' },
        high: { enabled: true, min: 50, max: 89, checkdelay: 0, timedelay: 0, ackmode: 'float', text: 'A high' },
        low: { enabled: false }, info: { enabled: false }
    },
    {
        name: 'passive', property: { variableId: 'tB' },
        highhigh: { enabled: false }, high: { enabled: false },
        low: { enabled: true, min: 0, max: 10, checkdelay: 1, timedelay: 0, ackmode: 'ackpassive', text: 'B low' },
        info: { enabled: false }
    },
    {
        name: 'slow', property: { variableId: 'tC' },
        highhigh: { enabled: false }, high: { enabled: false }, low: { enabled: false },
        info: { enabled: true, min: 1, max: 1, checkdelay: 3, timedelay: 1, ackmode: 'float', text: 'C info' }
    },
    {
        name: 'act', property: { variableId: 'tD', bitmask: 4 },
        highhigh: { enabled: false }, high: { enabled: false }, low: { enabled: false }, info: { enabled: false },
        actions: { enabled: true, values: [{ checkdelay: 1, timedelay: 1, min: 1, max: 1, type: 'setValue', variableId: 'out', actparam: '7' }] }
    }
];

// value of each tag at each tick (missing = unchanged)
const SEQUENCE = {
    0: { tA: 0, tB: 50, tC: 0, tD: 0 },
    2: { tA: 95 },
    3: { tB: 5 },
    6: { tA: 70, tC: 1 },
    7: { tD: 4 },
    9: { tA: 96, tB: 40 },
    10: { tC: 0 },
    11: { tD: 1 },
    14: { tA: 20, tC: 1 },
    17: { tB: 2, tD: 6 },
    19: { tA: 92 },
    22: { tB: 60, tD: 0 },
    25: { tA: 10 }
};
const ACKS = { 12: 'delayed^~^highhigh', 16: null, 24: null };
const TICKS = 30;

async function run(markAllEveryTick) {
    const clock = sinon.useFakeTimers({ now: T0, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const writes = [];
    const actions = [];
    const values = {};
    sinon.stub(storage, 'init').resolves();
    sinon.stub(storage, 'getAlarms').resolves([]);
    sinon.stub(storage, 'setAlarms').callsFake(async (list) => {
        writes.push([Math.round((Date.now() - T0) / 1000), list.map(a => [a.getId(), a.status, a.ontime && a.ontime - T0, a.offtime && a.offtime - T0, a.acktime && a.acktime - T0]).sort()]);
    });
    const events = new EventEmitter();
    const runtime = {
        settings: {}, events,
        logger: { info() {}, warn() {}, error() {} },
        devices: {
            getDeviceIdFromTag: () => 'dev',
            getDeviceValue: (dev, id) => (values[id] ? { value: values[id].value, ts: values[id].ts } : null),
            setDeviceValue: (dev, id, value) => actions.push([Math.round((Date.now() - T0) / 1000), id, value])
        },
        project: { getAlarms: async () => JSON.parse(JSON.stringify(DEFINITIONS)) },
        checkPermission: () => ({ show: true, enabled: true })
    };
    const manager = alarms.create(runtime);
    try {
        await manager.start();
        for (let tick = 0; tick < TICKS; tick++) {
            const changes = SEQUENCE[tick] || {};
            const changed = {};
            for (const id of Object.keys(changes)) {
                values[id] = { value: changes[id], ts: Date.now() };
                changed[id] = { id, value: changes[id] };
            }
            if (markAllEveryTick) {
                for (const id of Object.keys(values)) {
                    changed[id] = { id, value: values[id].value };
                }
            }
            if (Object.keys(changed).length) {
                events.emit('device-value:changed', { id: 'dev', values: changed });
            }
            if (ACKS[tick] !== undefined) {
                await manager.setAlarmAck(ACKS[tick], 'user', -1);
            }
            await clock.tickAsync(1000);
        }
        return { writes, actions, final: manager.getAlarmsValues(null, -1).map(a => [a.name, a.type, a.status]).sort() };
    } finally {
        await manager.stop();
        clock.restore();
        sinon.restore();
    }
}

describe('Alarms checked on change (021 TASK-006)', () => {
    it('AC-5: same states, history writes and actions as checking every alarm at every tick', async () => {
        const reference = await run(true);
        const onChange = await run(false);
        assert.ok(reference.writes.length >= 8, `the sequence exercises the alarms (${reference.writes.length} writes)`);
        assert.ok(reference.actions.length >= 1, 'the action ran');
        assert.deepEqual(onChange.writes, reference.writes);
        assert.deepEqual(onChange.actions, reference.actions);
        assert.deepEqual(onChange.final, reference.final);
    });

    it('checks only the alarms of the changed tags and the pending ones', async () => {
        const clock = sinon.useFakeTimers({ now: T0, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
        const reads = [];
        sinon.stub(storage, 'init').resolves();
        sinon.stub(storage, 'getAlarms').resolves([]);
        sinon.stub(storage, 'setAlarms').resolves();
        const events = new EventEmitter();
        const definitions = [];
        for (let i = 0; i < 100; i++) {
            definitions.push({ name: 'a' + i, property: { variableId: 't' + i },
                highhigh: { enabled: true, min: 90, max: 100, checkdelay: 1, timedelay: 0, ackmode: 'float', text: 'x' },
                high: { enabled: false }, low: { enabled: false }, info: { enabled: false } });
        }
        const manager = alarms.create({
            settings: {}, events, logger: { info() {}, warn() {}, error() {} },
            devices: { getDeviceIdFromTag: () => 'dev', getDeviceValue: (dev, id) => { reads.push(id); return { value: 0, ts: Date.now() }; } },
            project: { getAlarms: async () => definitions },
            checkPermission: () => ({ show: true, enabled: true })
        });
        try {
            await manager.start();
            await clock.tickAsync(3000);                 // init, load, first full scan
            reads.length = 0;
            await clock.tickAsync(3000);
            assert.deepEqual(reads, [], 'nothing changed: nothing checked');
            events.emit('device-value:changed', { id: 'dev', values: { t5: { id: 't5', value: 0 }, other: { id: 'other' } } });
            await clock.tickAsync(1000);
            assert.deepEqual(reads, ['t5']);
        } finally {
            await manager.stop();
            clock.restore();
            sinon.restore();
        }
    });
});
