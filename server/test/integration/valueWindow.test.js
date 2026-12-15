'use strict';

// TASK-002 (docs/specs/021-horizontal-scaling): grouped values through the real runtime and socket.io

const assert = require('node:assert/strict');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

describe('Grouped device values to the views (021 TASK-002)', () => {
    let fixture;
    const value = (id, v) => ({ id, value: v, timestamp: Date.now(), quality: 'good' });

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            projects: { a: { id: 3, permission: null } },
            settings: { liveValues: { windowMs: 50 } }
        });
        await fixture.runtime.start();
    });

    afterEach(async () => {
        await fixture.close();
    });

    it('AC-3: a vb=1 client gets one batch per window with the latest values of all devices', async () => {
        const client = await fixture.attached(token('operator', 1), { vb: '1' });
        client.emit('device-tags-subscribe', { tagsId: ['t1', 't2'] });
        await fixture.settle(client);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 1) } });
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 2) } });
        fixture.runtime.events.emit('device-value:changed', { id: 'd2', values: { t2: value('t2', 3), t3: value('t3', 4) } });
        const message = await fixture.waitFor(client, 'device-values', () => true, 2000);
        assert.deepEqual(message.batch.map(device => [device.id, device.values.map(v => [v.id, v.value])]),
            [['d1', [['t1', 2]]], ['d2', [['t2', 3]]]]);
        await fixture.settle(client);
        assert.equal(fixture.receivedOf(client, 'device-values').length, 1);
    });

    it('the values of a driver kept in an array indexed by tag id reach the view', async () => {
        const client = await fixture.attached(token('operator', 1), { vb: '1' });
        client.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(client);
        const varsValue = [];                   // modbus, s7, ...: varsValue[tagId] = ..., length 0
        varsValue['t1'] = value('t1', 1.65);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: varsValue });
        const message = await fixture.waitFor(client, 'device-values', () => true, 2000);
        assert.deepEqual(message.batch.map(device => [device.id, device.values.map(v => [v.id, v.value])]), [['d1', [['t1', 1.65]]]]);
    });

    it('an old client gets one { id, values } per device after the window', async () => {
        const client = await fixture.attached(token('operator', 1));
        client.emit('device-tags-subscribe', { tagsId: ['t1', 't2'] });
        await fixture.settle(client);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 1) } });
        fixture.runtime.events.emit('device-value:changed', { id: 'd2', values: { t2: value('t2', 3) } });
        await fixture.waitFor(client, 'device-values', () => true, 2000);
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.deepEqual(fixture.receivedOf(client, 'device-values').map(m => m.id), ['d1', 'd2']);
    });
});
