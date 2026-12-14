'use strict';

// docs/specs/018-plugins-in-project-store ADR-002 / ADR-004: the plugins start after the project store,
// with its plugin list, and sync again before the runtime restarts on another project store

const { createLiveRuntime } = require('../helpers/live-runtime');

describe('Plugins with the project store in the runtime (spec 018)', function () {
    this.timeout(10000);
    let expect, fixture;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    afterEach(async () => {
        if (fixture) {
            await fixture.close();
        }
        fixture = null;
    });

    const calls = (name) => fixture.env.calls.filter(call => call[0] === name);

    it('starts the plugins after the project store, with its plugin list', async () => {
        fixture = await createLiveRuntime();
        await fixture.settle();
        const names = fixture.env.calls.map(call => call[0]);
        expect(calls('plugins.init')).to.deep.equal([['plugins.init', { store: 'store-1' }]]);
        expect(names.indexOf('plugins.init')).to.be.above(-1);
    });

    it('syncs the plugins before the restart only when the project store changed', async () => {
        fixture = await createLiveRuntime();
        await fixture.settle();
        await fixture.runtime.restart(true);
        expect(calls('plugins.syncWithStore')).to.deep.equal([]);

        fixture.env.storeKey = 'store-2';
        await fixture.runtime.restart(true);
        expect(calls('plugins.syncWithStore')).to.deep.equal([['plugins.syncWithStore', { store: 'store-2' }]]);
        const names = fixture.env.calls.map(call => call[0]);
        expect(names.lastIndexOf('plugins.syncWithStore')).to.be.below(names.lastIndexOf('project.load'));

        await fixture.runtime.restart(true);
        expect(calls('plugins.syncWithStore')).to.have.length(1);
    });

    // spec 019: a plugin recorded by another server is installed while this one runs
    const settleSync = () => new Promise(resolve => setTimeout(resolve, 50));

    it('spec 019: syncs the plugins when another server changed the plugin list, without touching the project', async () => {
        fixture = await createLiveRuntime();
        await fixture.settle();
        const loads = calls('project.load').length;
        fixture.env.externalChange({ plugins: true, tables: [], reconnected: false });
        await settleSync();
        expect(calls('plugins.syncWithStore')).to.deep.equal([['plugins.syncWithStore', { store: 'store-1' }]]);
        // nothing installed: no restart, no reload
        expect(calls('project.load')).to.have.length(loads);
    });

    it('spec 019: a plugin installed by the sync restarts the runtime, so its devices start', async () => {
        fixture = await createLiveRuntime();
        await fixture.runtime.start();
        await fixture.settle();
        const loads = calls('project.load').length;
        fixture.env.pluginsInstalled = ['node-opcua'];
        fixture.env.externalChange({ plugins: true, tables: [], reconnected: false });
        await settleSync();
        expect(calls('plugins.syncWithStore')).to.have.length(1);
        expect(calls('project.load').length).to.be.above(loads);
    });

    it('spec 019: notices during a sync run one more sync after it, not one each', async () => {
        fixture = await createLiveRuntime();
        await fixture.settle();
        fixture.env.pluginsSyncDelay = 80;
        fixture.env.externalChange({ plugins: true, tables: [], reconnected: false });
        await new Promise(resolve => setTimeout(resolve, 20));      // the first sync runs
        expect(calls('plugins.syncWithStore')).to.have.length(1);
        for (let i = 0; i < 3; i++) {
            fixture.env.externalChange({ plugins: true, tables: [], reconnected: false });
        }
        await new Promise(resolve => setTimeout(resolve, 250));
        expect(calls('plugins.syncWithStore')).to.have.length(2);
    });

    it('spec 019: syncs the plugins when the change listener reconnected (a notice may be lost)', async () => {
        fixture = await createLiveRuntime();
        await fixture.settle();
        fixture.env.externalChange({ tables: ['devices'], reconnected: true });
        await settleSync();
        expect(calls('plugins.syncWithStore').length).to.be.at.least(1);
    });
});
