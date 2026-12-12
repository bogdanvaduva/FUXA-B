'use strict';

// TASK-002 (docs/specs/004-high-availability): the runtime processes the project only on the active server

const assert = require('node:assert/strict');
const { createLiveRuntime, token } = require('../helpers/live-runtime');
const { memoryLease } = require('../helpers/memory-lease');

describe('Runtime with high availability (004 TASK-002)', () => {
    let fixture, lease;

    async function setup(owner) {
        lease = memoryLease();
        if (owner) {
            lease.rows.set(3, { owner, expires: lease.clock.now + 15000 });
        }
        fixture = await createLiveRuntime({
            current: 'a',
            projects: { a: { id: 3, permission: null }, b: { id: 4, permission: null } },
            settings: { ha: { enabled: true, node: 'me', leaseSeconds: 15 }, storage: { type: 'postgres' }, runtimeProjects: ['b'] },
            leaseStore: lease
        });
        await fixture.runtime.start();
    }

    const waitUntil = async (fn) => {
        for (let i = 0; i < 100 && !fn(); i++) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.ok(fn());
    };

    afterEach(async () => {
        await fixture.close();
    });

    it('AC-2: the active server processes the project', async () => {
        await setup(null);
        assert.equal(fixture.runtime.ha.role(), 'active');
        assert.equal(fixture.runtime.isProcessing(), true);
        assert.equal(fixture.called('devices.start').length, 1);
        assert.equal(fixture.called('scheduler.load').length, 1);
        assert.equal(fixture.called('prt4.devices.start').length, 1);
        assert.equal(lease.rows.get(3).owner, 'me');
    });

    it('AC-2: a standby server serves the views but processes nothing', async () => {
        await setup('other');
        assert.equal(fixture.runtime.ha.role(), 'standby');
        assert.equal(fixture.runtime.isProcessing(), false);
        assert.deepEqual(fixture.called('devices.start'), []);
        assert.deepEqual(fixture.called('scheduler.load'), []);
        assert.deepEqual(fixture.called('prt4.devices.start'), []);
        assert.equal(fixture.called('project.load').length, 1);
        const client = await fixture.attached(token('operator', 1));
        assert.deepEqual(fixture.receivedOf(client, 'project-access'), [{ id: 3, name: 'a', granted: true }]);
    });

    it('AC-5: a device saved on a standby server is not started there', async () => {
        await setup('other');
        await fixture.runtime.update('set-device', { id: 'd1' });
        assert.deepEqual(fixture.called('devices.updateDevice'), []);
        // the same call on an active server starts it (the check above is not vacuous)
        lease.clock.now += 16000;
        await fixture.runtime.ha.claimNow();
        await fixture.runtime.update('set-device', { id: 'd1' });
        assert.equal(fixture.called('devices.updateDevice').length, 1);
    });

    it('AC-3: the standby starts processing when it gets the lease, and stops when it loses it', async () => {
        await setup('other');
        lease.clock.now += 16000;                   // the lease of 'other' expired
        await fixture.runtime.ha.claimNow();
        assert.equal(fixture.runtime.ha.role(), 'active');
        await waitUntil(() => fixture.called('devices.start').length === 1 && fixture.called('prt4.devices.start').length === 1);
        await fixture.runtime.update('set-device', { id: 'd1' });
        assert.equal(fixture.called('devices.updateDevice').length, 1);

        // another server took the lease (this one could not renew in time)
        lease.rows.set(3, { owner: 'other', expires: lease.clock.now + 60000 });
        await fixture.runtime.ha.claimNow();
        assert.equal(fixture.runtime.ha.role(), 'standby');
        await waitUntil(() => fixture.called('devices.stop').length === 1 && fixture.called('prt4.devices.stop').length === 1);
        assert.equal(fixture.called('gateway.closeAll').length, 1);
        assert.equal(fixture.runtime.isProcessing(), false);
    });

    it('AC-4: shutdown releases the lease', async () => {
        await setup(null);
        await fixture.runtime.shutdown();
        assert.equal(lease.rows.has(3), false);
    });
});
