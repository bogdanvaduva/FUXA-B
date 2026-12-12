'use strict';

// TASK-005 (docs/specs/002-project-runtimes): the runtime runs the project runtimes and serves the
// socket requests of a project with the runtime of that project

const assert = require('node:assert/strict');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

describe('runtime requests per project runtime', () => {
    let fixture;

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            projects: { a: { id: 3, permission: null }, b: { id: 4, permission: null } },
            settings: { runtimeProjects: ['b'], secureOnlyEditor: false }
        });
    });

    afterEach(async () => {
        await fixture.close();
    });

    it('reconciles the project runtimes before the clients are attached again', async () => {
        const early = await fixture.attached(token('operator', 1), { project: 'b' });
        assert.deepEqual(fixture.receivedOf(early, 'project-access')[0], { id: null, name: 'b', granted: false, reason: 'not-running' });
        await fixture.runtime.start();
        const access = await fixture.waitFor(early, 'project-access', message => message.granted);
        assert.deepEqual(access, { id: 4, name: 'b', granted: true });
        assert.deepEqual(fixture.called('project.readProject'), [['project.readProject', 4]]);
        assert.equal(fixture.called('prt4.devices.start').length, 1);
        assert.deepEqual(fixture.runtime.projectRuntimes.list(), [{ id: 4, name: 'b', state: 'running', devices: 0, error: null }]);
        assert.equal(fixture.env.contexts[4].settings.storage.project, 'b');
    });

    it('writes a tag with the devices of the socket project', async () => {
        await fixture.runtime.start();
        const client = await fixture.attached(token('operator', 1), { project: 'b' });
        client.emit('device-values', { cmd: 'set', var: { source: 'd1', id: 't1', value: 5 } });
        await fixture.settle(client);
        assert.deepEqual(fixture.called('prt4.devices.setDeviceValue'), [['prt4.devices.setDeviceValue', 'd1', 't1', 5, null]]);
        assert.deepEqual(fixture.called('devices.setDeviceValue'), []);
    });

    it('a socket of the open project still writes with the open project devices', async () => {
        await fixture.runtime.start();
        const client = await fixture.attached(token('operator', 1));
        client.emit('device-values', { cmd: 'set', var: { source: 'd1', id: 't1', value: 5 } });
        await fixture.settle(client);
        assert.equal(fixture.called('devices.setDeviceValue').length, 1);
        assert.deepEqual(fixture.called('prt4.devices.setDeviceValue'), []);
    });

    it('answers a history query from the DAQ of the socket project', async () => {
        await fixture.runtime.start();
        const client = await fixture.attached(token('operator', 1), { project: 'b' });
        client.emit('daq-query', { gid: 'g1', sids: ['t1'], from: 1, to: 2 });
        const result = await fixture.waitFor(client, 'daq-result');
        assert.deepEqual(result.result, [[[4]]]);
        assert.equal(fixture.called('prt4.daqstorage.getNodeValues').length, 1);
        assert.deepEqual(fixture.called('daqstorage.getNodeValues'), []);
    });

    it('ignores the editor requests of a socket of another project', async () => {
        await fixture.runtime.start();
        const client = await fixture.attached(token('admin', -1), { project: 'b' });
        client.emit('device-browse', { device: 'd1' });
        await fixture.settle(client);
        assert.deepEqual(fixture.called('devices.browseDevice'), []);
        assert.deepEqual(fixture.called('prt4.devices.browseDevice'), []);
        assert.ok(fixture.env.warnings.some(message => message.includes('device-browse: refused, only for the open project')));
    });

    it('sends the current values of the project runtime on a subscription', async () => {
        await fixture.runtime.start();
        fixture.env.runtimeValues[4] = { d1: { t1: { id: 't1', value: 7, timestamp: 1, quality: 'good' } } };
        const client = await fixture.attached(token('operator', 1), { project: 'b' });
        const open = await fixture.attached(token('operator', 1));
        client.emit('device-tags-subscribe', { tagsId: ['t1'], sendLastValue: true });
        const values = await fixture.waitFor(client, 'device-values');
        assert.deepEqual(values, { id: 'd1', values: [{ id: 't1', value: 7, timestamp: 1, quality: 'good' }] });
        await fixture.settle(client, open);
        assert.deepEqual(fixture.receivedOf(open, 'device-values'), []);
    });

    it('stops the project runtimes with the runtime', async () => {
        await fixture.runtime.start();
        await fixture.runtime.stop();
        assert.equal(fixture.called('prt4.devices.stop').length, 1);
        assert.deepEqual(fixture.runtime.projectRuntimes.list(), []);
    });

    it('reloads only the project runtime of a change of another project', async () => {
        await fixture.runtime.start();
        const open = await fixture.attached(token('operator', 1));
        fixture.env.externalChange({ tables: ['devices'], reconnected: false, otherProjects: [4] });
        for (let i = 0; i < 50 && !fixture.called('prt4.devices.stop').length; i++) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(fixture.called('prt4.devices.stop').length, 1);
        assert.equal(fixture.called('prt4.devices.start').length, 2);
        await new Promise(resolve => setTimeout(resolve, 1200));
        await fixture.settle(open);
        assert.deepEqual(fixture.receivedOf(open, 'project-changed'), []);
    });

    it('a change of the open project listing its id does not reload the project runtimes', async () => {
        await fixture.runtime.start();
        const open = await fixture.attached(token('operator', 1));
        fixture.env.externalChange({ tables: ['devices'], reconnected: false, scoped: true });
        await fixture.waitFor(open, 'project-changed', () => true, 4000);
        assert.deepEqual(fixture.called('prt4.devices.stop'), []);
    });

    it('a change without project ids reloads the project runtimes too', async () => {
        await fixture.runtime.start();
        const open = await fixture.attached(token('operator', 1));
        fixture.env.externalChange({ tables: ['devices'] });
        await fixture.waitFor(open, 'project-changed', () => true, 4000);
        assert.equal(fixture.called('prt4.devices.stop').length, 1);
    });
});
