'use strict';

// TASK-007 (docs/specs/002-project-runtimes): acceptance criteria AC-1 to AC-9 through the real runtime,
// the real live channel, the real project runtime manager and project runtimes, and browser clients

const assert = require('node:assert/strict');
const projectScope = require('../../runtime/storage/project-scope');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

const value = (id, v) => ({ id, value: v, timestamp: 1, quality: 'good' });

describe('Several projects running at once (002 acceptance)', () => {
    let fixture;

    async function start(runtimeProjects = ['b']) {
        fixture = await createLiveRuntime({
            current: 'a',
            projects: {
                a: { id: 3, permission: null },
                b: { id: 4, permission: { groups: 8 } },
                c: { id: 5, permission: null }
            },
            settings: { runtimeProjects, secureOnlyEditor: false }
        });
        fixture.env.definitions[4] = { devices: { d1: { id: 'd1', name: 'D1', enabled: true } } };
        await fixture.runtime.start();
    }

    afterEach(async () => {
        await fixture.close();
    });

    it('AC-1: lists the open project and the project runtimes', async () => {
        await start();
        assert.deepEqual(fixture.runtime.live.runningProject(), { id: 3, name: 'a' });
        assert.deepEqual(fixture.runtime.projectRuntimes.list(), [{ id: 4, name: 'b', state: 'running', devices: 1, error: null }]);
    });

    it('AC-2: a value of a device of B reaches the browsers of B only', async () => {
        await start();
        const onB = await fixture.attached(token('operator', 8), { project: 'b' });
        const onA = await fixture.attached(token('operator', 8));
        onB.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(onB);
        fixture.env.contexts[4].events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 42) } });
        fixture.env.contexts[4].events.emit('device-status:changed', { id: 'd1', status: 'connect-ok' });
        const received = await fixture.waitFor(onB, 'device-values');
        assert.deepEqual(received, { id: 'd1', values: [value('t1', 42)] });
        assert.deepEqual(await fixture.waitFor(onB, 'device-status'), { id: 'd1', status: 'connect-ok' });
        await fixture.settle(onA);
        assert.deepEqual(fixture.receivedOf(onA, 'device-values'), []);
        assert.deepEqual(fixture.receivedOf(onA, 'device-status'), []);
    });

    it('spec 021 AC-16: B runs its own alarms and scripts; its alarm status and console go to B only', async () => {
        await start();
        const prt = fixture.runtime.projectRuntimes.get(4);
        assert.ok(prt.alarmsMgr && prt.scriptsMgr && prt.notificatorMgr, 'managers of B');
        assert.notEqual(prt.alarmsMgr, fixture.runtime.alarmsMgr);
        const onB = await fixture.attached(token('operator', 8), { project: 'b' });
        const onA = await fixture.attached(token('operator', 8));
        await fixture.settle(onA);
        const before = fixture.receivedOf(onA, 'alarms-status').length;
        fixture.env.alarms = { highhigh: 1, high: 0, low: 0, info: 0, actions: [] };
        fixture.env.contexts[4].events.emit('alarms-status:changed');
        fixture.env.contexts[4].events.emit('script-console', { msg: 'from b', type: 'log' });
        assert.deepEqual(await fixture.waitFor(onB, 'alarms-status', (s) => s && s.highhigh === 1), fixture.env.alarms);
        assert.deepEqual(await fixture.waitFor(onB, 'script-console'), { msg: 'from b', type: 'log' });
        await fixture.settle(onA);
        assert.equal(fixture.receivedOf(onA, 'alarms-status').length, before);
        assert.deepEqual(fixture.receivedOf(onA, 'script-console'), []);
        await fixture.runtime.projectRuntimes.stopAll();
        assert.equal(prt.alarmsMgr, null);
    });

    it('spec 021 TASK-013: a browser of B asking the alarms status gets that of B', async () => {
        await start();
        const prt = fixture.runtime.projectRuntimes.get(4);
        prt.alarmsMgr.getAlarmsStatus = () => Promise.resolve({ of: 'b' });
        const onB = await fixture.attached(token('operator', 8), { project: 'b' });
        const onA = await fixture.attached(token('operator', 8));
        onB.emit('alarms-status', 'get');
        assert.deepEqual(await fixture.waitFor(onB, 'alarms-status', (s) => s && s.of === 'b'), { of: 'b' });
        onA.emit('alarms-status', 'get');
        const statusA = await fixture.waitFor(onA, 'alarms-status');
        assert.deepEqual(statusA, fixture.env.alarms);
    });

    it('AC-3: a user outside the groups of B is denied and gets nothing', async () => {
        await start();
        const denied = await fixture.attached(token('visitor', 4), { project: 'b' });
        assert.deepEqual(fixture.receivedOf(denied, 'project-access'), [{ id: 4, name: 'b', granted: false, reason: 'forbidden' }]);
        denied.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(denied);
        fixture.env.contexts[4].events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 1) } });
        await fixture.settle(denied);
        assert.deepEqual(fixture.receivedOf(denied, 'device-values'), []);
    });

    it('AC-4: a project that does not run is reported as not-running', async () => {
        await start();
        const client = await fixture.attached(token('admin', -1), { project: 'c' });
        assert.deepEqual(fixture.receivedOf(client, 'project-access'), [{ id: null, name: 'c', granted: false, reason: 'not-running' }]);
    });

    it('AC-5: writes and history queries of a browser of B are served by B', async () => {
        await start();
        const client = await fixture.attached(token('operator', 8), { project: 'b' });
        client.emit('device-values', { cmd: 'set', var: { source: 'd1', id: 't1', value: 9 } });
        client.emit('daq-query', { gid: 'g', sids: ['t1'], from: 1, to: 2 });
        await fixture.waitFor(client, 'daq-result');
        assert.equal(fixture.called('prt4.devices.setDeviceValue').length, 1);
        assert.equal(fixture.called('prt4.daqstorage.getNodeValues').length, 1);
        assert.deepEqual(fixture.called('devices.setDeviceValue'), []);
        assert.deepEqual(fixture.called('daqstorage.getNodeValues'), []);
    });

    it('AC-6: a device saved in B reloads B and not the open project', async () => {
        await start();
        const openStops = fixture.called('devices.stop').length;
        fixture.env.definitions[4] = { devices: { d1: { id: 'd1' }, d2: { id: 'd2' } } };
        await fixture.runtime.projectRuntimes.reloadProject(4);
        assert.equal(fixture.called('prt4.devices.stop').length, 1);
        assert.equal(fixture.called('prt4.devices.start').length, 2);
        assert.equal(fixture.called('devices.stop').length, openStops);
        assert.equal(fixture.runtime.projectRuntimes.list()[0].devices, 2);
    });

    it('AC-7: B records its history with its own scope', async () => {
        await start();
        const settings = fixture.env.contexts[4].settings;
        assert.equal(settings.storage.project, 'b');
        assert.equal(projectScope.daqFilePrefix(settings), 'p_b_');
        assert.equal(projectScope.daqFilePrefix(fixture.settings), '');
    });

    it('AC-8: the open project is not run twice and an unknown name is reported', async () => {
        await start(['a', 'x']);
        assert.deepEqual(fixture.runtime.projectRuntimes.list(), [
            { id: null, name: 'x', state: 'unknown', devices: 0, error: 'project not found' }
        ]);
        assert.deepEqual(fixture.called('project.readProject'), []);
        assert.ok(fixture.env.warnings.some(message => message.includes("'x'")));
    });

    it('AC-9: a browser that names no project works on the open project', async () => {
        await start();
        const client = await fixture.attached(token('operator', 8));
        assert.deepEqual(fixture.receivedOf(client, 'project-access'), [{ id: 3, name: 'a', granted: true }]);
        client.emit('device-values', { cmd: 'set', var: { source: 'd1', id: 't1', value: 1 } });
        await fixture.settle(client);
        assert.equal(fixture.called('devices.setDeviceValue').length, 1);
    });
});
