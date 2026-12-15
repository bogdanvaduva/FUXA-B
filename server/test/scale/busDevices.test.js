'use strict';

// spec 021 TASK-018: commands over the bus and the bus devices facade (design §4.4, §4.5)

const assert = require('node:assert/strict');
const { createHub, createMemoryBus } = require('../helpers/memory-bus');
const valuesModule = require('../../runtime/scale/values');
const busDevices = require('../../runtime/scale/bus-devices');
const commandsModule = require('../../runtime/scale/commands');
const devicesModule = require('../../runtime/devices');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

const definitions = {
    d1: { id: 'd1', name: 'Plc1', enabled: true, property: { address: '10.0.0.1' }, tags: { t1: { id: 't1', name: 'Speed', format: '0.0', daq: { enabled: true } } } },
    d2: { id: 'd2', name: 'Plc2', enabled: true, tags: { t2: { id: 't2', name: 'Level' } } }
};

function frontRuntime() {
    return {
        logger: quiet,
        settings: {},
        project: { getDevices: () => definitions, getDevice: (name) => Object.values(definitions).find(d => d.name === name || d.id === name), getServer: () => null },
        daqStorage: { getNodesValues: async (ids) => ids.map(id => [{ id, value: 1 }]) }
    };
}

describe('Commands and the bus devices facade (spec 021 TASK-018)', () => {
    let hub;
    let frontBus;
    let workerBus;
    let values;
    let facade;
    let worker;
    let calls;
    let owner;

    beforeEach(async () => {
        hub = createHub();
        frontBus = createMemoryBus(hub, { node: 'front-a', commandTimeoutMs: 500 });
        workerBus = createMemoryBus(hub, { node: 'w1' });
        calls = [];
        owner = 'w1';
        const localDevices = {
            setTagValue: async (tagId, value) => { calls.push(['setTagValue', tagId, value]); return true; },
            setDeviceValue: async (deviceId, tagId, value) => { calls.push(['setDeviceValue', deviceId, tagId, value]); },
            browseDevice: async (deviceId, node) => ({ browsed: deviceId, node }),
            readNodeAttribute: async () => { throw Object.assign(new Error('node unknown'), { code: 'bad-node' }); },
            enableDevice: (name, enable) => { calls.push(['enableDevice', name, enable]); }
        };
        worker = commandsModule.create({ bus: workerBus, logger: quiet, devicesOf: (pid) => (pid === 1 ? localDevices : null) });
        await worker.start();
        values = valuesModule.createFront({ bus: frontBus, logger: quiet, dispatch() {}, emitStatus() {} });
        await values.follow(1);
        facade = busDevices.create({ bus: frontBus, projectId: 1, values, ownerOf: () => owner, timeoutMs: 500, logger: quiet });
        facade.init(frontRuntime());
        await facade.start();
    });

    afterEach(async () => {
        worker.stop();
        values.close();
        await frontBus.close();
        await workerBus.close();
    });

    it('AC 1: a write on the front reaches the owner and the reply comes back', async () => {
        assert.equal(await facade.setTagValue('t1', 42), true);
        assert.equal(await facade.setDeviceValue('d1', 't1', 7), null);
        assert.deepEqual(calls, [['setTagValue', 't1', 42], ['setDeviceValue', 'd1', 't1', 7]]);
        assert.deepEqual(await facade.browseDevice('d1', 'root'), { browsed: 'd1', node: 'root' });
        await assert.rejects(facade.readNodeAttribute('d1', 'x'), (err) => err.code === 'bad-node' && err.message === 'node unknown');
        await facade.enableDevice('Plc1', false);
        assert.deepEqual(calls[2], ['enableDevice', 'Plc1', false]);
    });

    it('AC 2: no owner → no-owner; bus down → bus-unavailable at once; a late command is not run', async () => {
        owner = null;
        await assert.rejects(facade.setTagValue('t1', 1), (err) => err.code === 'no-owner');
        owner = 'w1';
        hub.down();
        const started = Date.now();
        await assert.rejects(facade.setTagValue('t1', 1), (err) => err.code === 'bus-unavailable');
        assert.ok(Date.now() - started < 100);
        hub.up();
        // the worker is busy: a short command's deadline passes before it is read
        worker.register('slow', async () => { await wait(200); return 'done'; });
        const slow = frontBus.sendCommand('w1', { type: 'slow' }, { timeoutMs: 1000 });
        const late = busDevices.create({ bus: frontBus, projectId: 1, values, ownerOf: () => 'w1', timeoutMs: 50, logger: quiet });
        late.init(frontRuntime());
        await late.start();
        await assert.rejects(late.setTagValue('t1', 99), (err) => err.code === 'timeout');
        assert.equal(await slow, 'done');
        await wait(50);
        assert.ok(!calls.some(c => c[2] === 99), 'the late write is never run');
    });

    it('the worker refuses a call outside the allowed functions and a project it does not run', async () => {
        await assert.rejects(frontBus.sendCommand('w1', { type: 'write', projectId: 1, fn: 'stop', args: [] }), (err) => err.code === 'refused');
        await assert.rejects(frontBus.sendCommand('w1', { type: 'write', projectId: 2, fn: 'setTagValue', args: ['t', 1] }), (err) => err.code === 'no-owner');
        await assert.rejects(frontBus.sendCommand('w1', { type: 'nope' }), (err) => err.code === 'refused');
    });

    it('a device owned here runs on the local devices manager, without the bus', async () => {
        const local = { setTagValue: async () => 'local' };
        const both = busDevices.create({ bus: frontBus, projectId: 1, values, ownerOf: () => null, local: () => local, logger: quiet });
        both.init(frontRuntime());
        await both.start();
        assert.equal(await both.setTagValue('t1', 1), 'local');
    });

    it('reads come from the value cache and the definition', async () => {
        await workerBus.publishValues(1, 'd1', { t1: { id: 't1', value: 3.5, timestamp: 10 } });
        for (let i = 0; i < 100 && facade.getTagValue('t1') !== 3.5; i++) {
            await wait(10);
        }
        assert.equal(facade.getTagValue('t1'), 3.5);
        assert.deepEqual(facade.getTagValue('t1', true), { id: 't1', value: 3.5, timestamp: 10 });
        assert.deepEqual(facade.getDeviceValue('d1', 't1'), { id: 't1', value: 3.5, timestamp: 10 });
        assert.equal(facade.getDeviceValue('d2', 't1'), null);
        assert.deepEqual(facade.getDevicesValues(), { d1: { t1: { id: 't1', value: 3.5, timestamp: 10 } } });
        assert.equal(facade.getDeviceIdFromTag('t2'), 'd2');
        assert.equal(facade.getTagFormat('t1'), '0.0');
        assert.equal(facade.getTagId('Level'), 't2');
        assert.equal(facade.getTagId('Level', 'Plc1'), null);
        assert.deepEqual(facade.getTagDaqSettings('t1'), { enabled: true });
        assert.deepEqual(facade.getDeviceProperty('Plc1'), { address: '10.0.0.1' });
        assert.equal(facade.getDevice('Plc1'), null);
        assert.equal(facade.isWoking(), false);
        facade.setStatus('d1', 'connect-ok');
        assert.deepEqual(facade.getDevicesStatus(), { d1: 'connect-ok' });
        assert.deepEqual(await facade.getHistoricalTags(['t1'], 1, 2), [[{ id: 't1', value: 1 }]]);
    });

    it('AC 3: the facade has exactly the exports of the devices manager', () => {
        assert.deepEqual(Object.keys(facade).sort(), Object.keys(devicesModule.create()).sort());
    });
});
