'use strict';

// TASK-007: end-to-end acceptance of docs/specs/001-project-live-updates (PRD AC-1 to AC-9), through the
// real runtime, the real live channel, real socket.io connections and the admin endpoint.

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const authJwt = require('../../api/jwt-helper');
const liveApi = require('../../api/live');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

const G = 4;                    // the group of project P
const PROJECTS = {
    P: { id: 3, permission: { groups: G } },
    Q: { id: 5, permission: { groups: 8 } }
};
const value = (id, v) => ({ id, value: v, timestamp: 1, quality: 'good' });
const LIVE_EVENTS = ['device-values', 'device-status', 'alarms-status', 'scheduler:event-active', 'script-console', 'project-changed'];

describe('project live updates (PRD AC-1 to AC-9)', () => {
    let fixture;

    async function start(settings) {
        fixture = await createLiveRuntime({ current: 'P', projects: PROJECTS, settings });
        await fixture.runtime.start();
    }

    afterEach(async () => {
        fixture && await fixture.close();
        fixture = null;
    });

    function produceEverything() {
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 1) } });
        fixture.runtime.events.emit('device-status:changed', { id: 'd1', status: 'connect-ok' });
        fixture.runtime.events.emit('alarms-status:changed');
        fixture.runtime.events.emit('script-console', { msg: 'x' });
        fixture.runtime.live.emitToRunning('scheduler:event-active', { schedulerId: 's1', active: true });
    }

    function liveEventsOf(client) {
        return client.received.filter(([event]) => LIVE_EVENTS.includes(event));
    }

    it('AC-1: a user outside the project group receives nothing of P and is told there is no access', async () => {
        await start();
        const outsider = await fixture.session(token('u', 2));
        outsider.emit('device-tags-subscribe', { tagsId: ['t1'], sendLastValue: true });
        outsider.emit('device-status', 'get');
        outsider.emit('alarms-status', 'get');
        const access = await fixture.waitFor(outsider, 'project-access');
        assert.deepEqual(access, { id: 3, name: 'P', granted: false, reason: 'forbidden' });
        produceEverything();
        await fixture.settle(outsider);
        assert.deepEqual(liveEventsOf(outsider), []);
    });

    // docs/specs/001-project-live-updates ADR-006: with secureOnlyEditor the views are open to everyone
    it('with only the editor secured, a browser not signed in gets the live values of a restricted project', async () => {
        await start({ secureOnlyEditor: true });
        const viewer = await fixture.session(null);
        const access = await fixture.waitFor(viewer, 'project-access');
        assert.deepEqual(access, { id: 3, name: 'P', granted: true });
        viewer.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(viewer);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 7) } });
        assert.deepEqual(await fixture.waitFor(viewer, 'device-values'), { id: 'd1', values: [value('t1', 7)] });
        const outsider = await fixture.attached(token('u', 2));
        assert.equal(outsider.received.find(([event]) => event === 'project-access')[1].granted, true);
    });

    it('AC-2: a user of the project receives the new value of a tag', async () => {
        await start();
        const member = await fixture.attached(token('m', G));
        member.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(member);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t1: value('t1', 42) } });
        const message = await fixture.waitFor(member, 'device-values');
        assert.deepEqual(message, { id: 'd1', values: [value('t1', 42)] });
    });

    it('AC-3: two browsers of P are told that P changed, with P named', async () => {
        await start();
        const first = await fixture.attached(token('m1', G));
        const second = await fixture.attached(token('m2', G));
        fixture.env.externalChange({ tables: ['views'] });
        for (const client of [first, second]) {
            const message = await fixture.waitFor(client, 'project-changed', () => true, 4000);
            assert.deepEqual(message, { tables: ['views'], project: { id: 3, name: 'P' } });
        }
    });

    it('AC-4: after a switch to Q every browser is told, members of Q get its updates and the others nothing', async () => {
        await start();
        const both = await fixture.attached(token('both', G | 8));
        const onlyP = await fixture.attached(token('onlyP', G));
        fixture.env.current = 'Q';
        await fixture.runtime.restart();
        assert.deepEqual(await fixture.waitFor(both, 'project-access', message => message.id === 5), { id: 5, name: 'Q', granted: true });
        assert.deepEqual(await fixture.waitFor(onlyP, 'project-access', message => message.id === 5),
            { id: 5, name: 'Q', granted: false, reason: 'forbidden' });
        fixture.settings.broadcastAll = true;
        fixture.runtime.live.emitToProject(3, 'device-values', { id: 'old', values: [] });
        produceEverything();
        await fixture.settle(both, onlyP);
        assert.deepEqual(fixture.receivedOf(both, 'device-values'), [{ id: 'd1', values: [value('t1', 1)] }]);
        assert.equal(fixture.receivedOf(both, 'device-status').length, 1);
        assert.deepEqual(liveEventsOf(onlyP), []);
    });

    it('AC-5: with security disabled any browser receives the updates of the running project', async () => {
        await start({ secureEnabled: false, broadcastAll: true });
        const anyone = await fixture.attached();
        assert.equal(fixture.receivedOf(anyone, 'project-access')[0].granted, true);
        produceEverything();
        await fixture.settle(anyone);
        assert.equal(fixture.receivedOf(anyone, 'device-values').length, 1);
        assert.equal(fixture.receivedOf(anyone, 'device-status').length, 1);
        assert.equal(fixture.receivedOf(anyone, 'alarms-status').length, 1);
    });

    it('AC-6: a browser subscribed to T1 and T2 does not receive T3 (broadcast all off)', async () => {
        await start({ broadcastAll: false });
        const member = await fixture.attached(token('m', G));
        member.emit('device-tags-subscribe', { tagsId: ['t1', 't2'] });
        await fixture.settle(member);
        fixture.runtime.events.emit('device-value:changed', { id: 'd1', values: { t3: value('t3', 3), t2: value('t2', 2) } });
        await fixture.settle(member);
        assert.deepEqual(fixture.receivedOf(member, 'device-values'), [{ id: 'd1', values: [value('t2', 2)] }]);
    });

    it('AC-7: a connection not attached to a project gets unauthorized for a write and a history query', async () => {
        await start({ secureOnlyEditor: false });
        const outsider = await fixture.attached(token('u', 2));
        const variable = { source: 'd1', id: 't1', value: 9 };
        outsider.emit('device-values', { cmd: 'set', var: variable });
        outsider.emit('daq-query', { gid: 'g', sids: ['t1'], from: 1, to: 2 });
        assert.deepEqual(await fixture.waitFor(outsider, 'device-values'), { cmd: 'set-unauthorized', var: variable });
        assert.deepEqual(await fixture.waitFor(outsider, 'daq-error'), { gid: 'g', error: 'unauthorized' });
        assert.deepEqual(fixture.called('devices.setDeviceValue'), []);
        assert.deepEqual(fixture.called('daqstorage.getNodeValues'), []);
    });

    it('AC-8: attached and not attached connections receive the heartbeat', async () => {
        await start();
        const member = await fixture.attached(token('m', G));
        const outsider = await fixture.attached(token('u', 2));
        fixture.env.heartbeat();
        await fixture.settle(member, outsider);
        assert.equal(fixture.receivedOf(member, 'heartbeat').length, 1);
        assert.equal(fixture.receivedOf(outsider, 'heartbeat').length, 1);
    });

    it('AC-9: with three browsers attached to P an administrator sees 3 connections for P', async () => {
        await start();
        for (const id of ['m1', 'm2', 'm3']) {
            await fixture.attached(token(id, G));
        }
        await fixture.attached(token('u', 2));
        liveApi.init(fixture.runtime, (req, res, next) => next(), () => authJwt.adminGroups[0]);
        const app = express();
        app.use(liveApi.app());
        const server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        try {
            const body = await new Promise((resolve, reject) => {
                http.get(`http://127.0.0.1:${server.address().port}/api/live/connections`, response => {
                    let data = '';
                    response.on('data', chunk => { data += chunk; });
                    response.on('end', () => resolve(JSON.parse(data)));
                }).on('error', reject);
            });
            assert.deepEqual(JSON.parse(JSON.stringify(body)), {
                running: { id: 3, name: 'P' },
                projects: [{ id: 3, name: 'P', connections: 3 }],
                unattached: 1,
                total: 4
            });
        } finally {
            await new Promise(resolve => server.close(resolve));
        }
    });
});
