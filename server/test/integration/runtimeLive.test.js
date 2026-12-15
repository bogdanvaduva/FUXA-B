'use strict';

// TASK-002 (docs/specs/001-project-live-updates): the live channel wired into the runtime

const assert = require('node:assert/strict');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

describe('runtime live channel wiring', () => {
    let fixture;

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            projects: { a: { id: 3, permission: null }, b: { id: 5, permission: null } }
        });
    });

    afterEach(async () => {
        await fixture.close();
    });

    it('sends project-access of the running project to a client that connects', async () => {
        await fixture.runtime.start();
        const client = await fixture.session(token('operator', 1));
        const access = await fixture.waitFor(client, 'project-access');
        assert.deepEqual(access, { id: 3, name: 'a', granted: true });
        assert.deepEqual(fixture.runtime.live.runningProject(), { id: 3, name: 'a' });
    });

    it('sends a new project-access to every client when restart loads another project', async () => {
        await fixture.runtime.start();
        const first = await fixture.attached(token('operator', 1));
        const second = await fixture.attached(token('other', 2));
        fixture.env.current = 'b';
        await fixture.runtime.restart();
        for (const client of [first, second]) {
            const access = await fixture.waitFor(client, 'project-access', message => message.id === 5);
            assert.deepEqual(access, { id: 5, name: 'b', granted: true });
        }
        assert.equal(fixture.called('project.load').length, 2);
        assert.deepEqual(fixture.runtime.live.countByProject().projects, [{ id: 5, name: 'b', connections: 2 }]);
    });
});

// TASK-003: runtime updates only to the room of the running project
describe('runtime live updates to the project room', () => {
    let fixture;
    let granted;
    let denied;

    const value = (id, v) => ({ id, value: v, timestamp: 1, quality: 'good' });

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            projects: { a: { id: 3, permission: { groups: 4 } } }
        });
        await fixture.runtime.start();
        granted = await fixture.attached(token('operator', 4));
        denied = await fixture.attached(token('visitor', 2));
        assert.equal(fixture.receivedOf(granted, 'project-access')[0].granted, true);
        assert.equal(fixture.receivedOf(denied, 'project-access')[0].granted, false);
    });

    afterEach(async () => {
        await fixture.close();
    });

    for (const broadcastAll of [true, false]) {
        it(`sends device values only to the granted client (broadcastAll ${broadcastAll})`, async () => {
            fixture.settings.broadcastAll = broadcastAll;
            for (const client of [granted, denied]) {
                client.emit('device-tags-subscribe', { tagsId: ['t1'] });
            }
            await fixture.settle(granted, denied);
            fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 7) } });
            await fixture.settle(granted, denied);
            assert.deepEqual(fixture.receivedOf(granted, 'device-values'), [{ id: 'd1', values: [value('t1', 7)] }]);
            assert.deepEqual(fixture.receivedOf(denied, 'device-values'), []);
        });
    }

    it('sends device status, alarms status, script console and script command only to the granted client', async () => {
        fixture.runtime.events.emit('device-status:changed', { id: 'd1', status: 'connect-ok' });
        fixture.runtime.events.emit('alarms-status:changed');
        fixture.runtime.events.emit('script-console', { msg: 'hello' });
        fixture.runtime.scriptSendCommand({ command: 'view', params: ['v1'] });
        await fixture.settle(granted, denied);
        assert.deepEqual(fixture.receivedOf(granted, 'device-status'), [{ id: 'd1', status: 'connect-ok' }]);
        assert.deepEqual(fixture.receivedOf(granted, 'alarms-status'), [fixture.env.alarms]);
        assert.deepEqual(fixture.receivedOf(granted, 'script-console'), [{ msg: 'hello' }]);
        assert.deepEqual(fixture.receivedOf(granted, 'script-command'), [{ command: 'view', params: ['v1'] }]);
        for (const event of ['device-status', 'alarms-status', 'script-console', 'script-command']) {
            assert.deepEqual(fixture.receivedOf(denied, event), [], event);
        }
    });

    it('sends project-changed with the running project after an external change', async () => {
        fixture.env.externalChange({ tables: ['devices'] });
        const message = await fixture.waitFor(granted, 'project-changed', () => true, 4000);
        assert.deepEqual(message, { tables: ['devices'], project: { id: 3, name: 'a' } });
        await fixture.settle(denied);
        assert.deepEqual(fixture.receivedOf(denied, 'project-changed'), []);
    });

    it('sends the heartbeat to every client', async () => {
        fixture.env.heartbeat();
        await fixture.settle(granted, denied);
        assert.equal(fixture.receivedOf(granted, 'heartbeat').length, 1);
        assert.equal(fixture.receivedOf(denied, 'heartbeat').length, 1);
    });

    it('does not send a tag the granted client did not subscribe to (broadcastAll off)', async () => {
        granted.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(granted);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t2: value('t2', 9) } });
        await fixture.settle(granted);
        // spec 021 FR-3: nothing is sent to a client for tags it did not subscribe to (before: an empty list)
        assert.deepEqual(fixture.receivedOf(granted, 'device-values'), []);
    });

    it('has no direct io emit left in runtime/index.js', () => {
        const source = require('node:fs').readFileSync(require.resolve('../../runtime/index.js'), 'utf8');
        assert.doesNotMatch(source, /io\.emit|io\.sockets\.sockets/);
    });
});

// TASK-005: socket requests gated on the attachment to the running project
describe('runtime socket requests gated on the project', () => {
    let fixture;

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            settings: { secureOnlyEditor: false },
            projects: { a: { id: 3, permission: { groups: 4 } } }
        });
        await fixture.runtime.start();
    });

    afterEach(async () => {
        await fixture.close();
    });

    const runtimeCalls = () => fixture.env.calls.filter(([name]) => !['project.load', 'devices.start', 'scheduler.load'].includes(name));

    it('answers set-unauthorized to a denied write and does not write', async () => {
        const denied = await fixture.attached(token('visitor', 2));
        const variable = { source: 'd1', id: 't1', value: 1 };
        denied.emit('device-values', { cmd: 'set', var: variable });
        const reply = await fixture.waitFor(denied, 'device-values');
        assert.deepEqual(reply, { cmd: 'set-unauthorized', var: variable });
        assert.deepEqual(fixture.called('devices.setDeviceValue'), []);
        assert.ok(fixture.env.warnings.some(message => /device-values: refused, socket not attached/.test(message)));
    });

    it('answers daq-error unauthorized to a denied query and does not query the store', async () => {
        const denied = await fixture.attached(token('visitor', 2));
        denied.emit('daq-query', { gid: 'g1', sids: ['t1'], from: 1000, to: 2000 });
        const reply = await fixture.waitFor(denied, 'daq-error');
        assert.deepEqual(reply, { gid: 'g1', error: 'unauthorized' });
        assert.deepEqual(fixture.called('daqstorage.getNodeValues'), []);
    });

    it('makes no runtime call for the other requests of a denied socket', async () => {
        const denied = await fixture.attached(token('visitor', 2));
        const before = runtimeCalls().length;
        denied.emit('device-status', 'get');
        denied.emit('device-values', 'get');
        denied.emit('alarms-status', 'get');
        denied.emit('device-enable', { deviceName: 'd1', enable: false });
        denied.emit('recipe:cancel-execution', { recipeId: 'r1' });
        denied.emit('device-browse', { device: 'd1' });
        denied.emit('device-find-devices', { device: 'd1' });
        denied.emit('device-node-attribute', { device: 'd1' });
        denied.emit('device-property', { endpoint: 'x', type: 'y' });
        denied.emit('device-tags-request', { deviceId: 'd1' });
        denied.emit('device-webapi-request', { property: {} });
        denied.emit('device-tags-subscribe', { tagsId: ['t1'], sendLastValue: true });
        await fixture.settle(denied);
        assert.deepEqual(runtimeCalls().slice(before), []);
        for (const event of ['device-status', 'alarms-status', 'device-browse', 'device-property', 'device-tags-request', 'device-webapi-request']) {
            assert.deepEqual(fixture.receivedOf(denied, event), [], event);
        }
    });

    it('serves a write and a query sent right after connecting, before project-access arrives', async () => {
        const client = await fixture.session(token('operator', 4));
        client.emit('device-values', { cmd: 'set', var: { source: 'd1', id: 't1', value: 5 } });
        client.emit('daq-query', { gid: 'g1', sids: ['t1'], from: 1000, to: 2000 });
        await fixture.waitFor(client, 'daq-result');
        await fixture.settle(client);
        assert.deepEqual(fixture.called('devices.setDeviceValue'), [['devices.setDeviceValue', 'd1', 't1', 5, null]]);
        assert.deepEqual(fixture.receivedOf(client, 'device-values').filter(message => message.cmd), []);
    });

    it('still refuses an admin-only request of a granted non-admin socket', async () => {
        const client = await fixture.attached(token('operator', 4));
        client.emit('device-browse', { device: 'd1' });
        client.emit('device-tags-request', { deviceId: 'd1' });
        await fixture.settle(client);
        assert.deepEqual(fixture.called('devices.browseDevice'), []);
        assert.deepEqual(fixture.called('devices.getDeviceTagsResult'), []);
        assert.ok(fixture.env.warnings.some(message => /device-browse: unauthorized request/.test(message)));
    });

    it('does not gate host-interfaces', async () => {
        const denied = await fixture.attached(token('visitor', 2));
        denied.emit('host-interfaces', 'get');
        await fixture.settle(denied);
        assert.ok(fixture.env.warnings.some(message => /host-interfaces: unauthorized request/.test(message)));
        assert.ok(!fixture.env.warnings.some(message => /host-interfaces: refused/.test(message)));
    });
});
