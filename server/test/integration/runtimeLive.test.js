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
