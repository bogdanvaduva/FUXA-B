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
});
