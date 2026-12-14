'use strict';

// TASK-003 (docs/specs/003-editing-together): presence of the editors, AC-7

const assert = require('node:assert/strict');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

describe('Editor presence (003 TASK-003)', () => {
    let fixture;

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            projects: { a: { id: 3, permission: null }, b: { id: 4, permission: null }, c: { id: 5, permission: null } },
            settings: { runtimeProjects: ['b'] }
        });
        await fixture.runtime.start();
    });

    afterEach(async () => {
        await fixture.close();
    });

    const presenceOf = (client) => fixture.receivedOf(client, 'editor-presence');

    it('AC-7: the editors of the project see who edits which view, until they leave', async () => {
        const e1 = await fixture.attached(token('e1', -1));
        const e2 = await fixture.attached(token('e2', -1));
        const other = await fixture.attached(token('e3', -1), { project: 'b' });
        e1.emit('editor-presence', { viewId: 'v1' });
        const seen = await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 1);
        assert.deepEqual(seen, { editors: [{ id: e1.id, user: 'e1', viewId: 'v1' }] });

        e2.emit('editor-presence', { viewId: 'v2' });
        const both = await fixture.waitFor(e1, 'editor-presence', message => message.editors.length === 2);
        assert.deepEqual(both.editors.map(editor => [editor.user, editor.viewId]).sort(), [['e1', 'v1'], ['e2', 'v2']]);

        e1.close();
        const after = await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 1 && message.editors[0].user === 'e2');
        assert.deepEqual(after, { editors: [{ id: e2.id, user: 'e2', viewId: 'v2' }] });

        await fixture.settle(other);
        assert.deepEqual(presenceOf(other), []);
    });

    it('a view of null ends the presence without leaving', async () => {
        const e1 = await fixture.attached(token('e1', -1));
        const e2 = await fixture.attached(token('e2', -1));
        e1.emit('editor-presence', { viewId: 'v1' });
        await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 1);
        e1.emit('editor-presence', { viewId: null });
        await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 0);
        // the same view again sends nothing new
        const count = presenceOf(e2).length;
        e1.emit('editor-presence', { viewId: null });
        await fixture.settle(e1, e2);
        assert.equal(presenceOf(e2).length, count);
    });

    it('refuses the presence of a non-admin and of a socket of another project', async () => {
        const viewer = await fixture.attached(token('op', 1));
        const onB = await fixture.attached(token('e3', -1), { project: 'b' });
        const editor = await fixture.attached(token('e1', -1));
        viewer.emit('editor-presence', { viewId: 'v1' });
        onB.emit('editor-presence', { viewId: 'v1' });
        await fixture.settle(viewer, onB, editor);
        assert.deepEqual(presenceOf(editor), []);
        assert.ok(fixture.env.warnings.some(message => message.includes('editor-presence: unauthorized request from op')));
        assert.ok(fixture.env.warnings.some(message => message.includes('editor-presence: refused, only for the open project')));
    });

    it('a socket moved to another project no longer edits the view of the old one', async () => {
        const e1 = await fixture.attached(token('e1', -1));
        const e2 = await fixture.attached(token('e2', -1));
        e1.emit('editor-presence', { viewId: 'v1' });
        await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 1);
        fixture.env.current = 'c';
        await fixture.runtime.restart();
        await fixture.waitFor(e1, 'project-access', message => message.id === 5);
        await fixture.waitFor(e2, 'project-access', message => message.id === 5);
        const e3 = await fixture.attached(token('e3', -1));
        e3.emit('editor-presence', { viewId: 'v9' });
        const seen = await fixture.waitFor(e2, 'editor-presence', message => message.editors.some(editor => editor.user === 'e3'));
        assert.deepEqual(seen, { editors: [{ id: e3.id, user: 'e3', viewId: 'v9' }] });
    });

    it('ignores a view id that is not a short string', async () => {
        const e1 = await fixture.attached(token('e1', -1));
        const e2 = await fixture.attached(token('e2', -1));
        e1.emit('editor-presence', { viewId: { $gt: 1 } });
        e1.emit('editor-presence', { viewId: 'x'.repeat(500) });
        await fixture.settle(e1, e2);
        assert.deepEqual(presenceOf(e2), []);
    });

    it('AC-10: the editors are published to the other servers, theirs reach the room without a project reload', async () => {
        const e1 = await fixture.attached(token('e1', -1));
        const e2 = await fixture.attached(token('e2', -1));
        e1.emit('editor-presence', { viewId: 'v1' });
        await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 1);
        await fixture.settle(e1, e2);
        assert.deepEqual(fixture.env.presence.pop(), { type: 'editors', project: 3, editors: [{ id: e1.id, user: 'e1', viewId: 'v1' }] });

        const loads = fixture.called('project.load').length;
        fixture.env.externalChange({ presence: { type: 'editors', project: 3, editors: [{ id: 'remote1', user: 'ionut', viewId: 'v2' }] }, origin: 'S2', tables: [] });
        const both = await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 2);
        assert.deepEqual(both.editors.map(editor => editor.user).sort(), ['e1', 'ionut']);

        fixture.env.externalChange({ presence: { type: 'bye' }, origin: 'S2', tables: [] });
        await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 1);
        await new Promise(resolve => setTimeout(resolve, 1100));    // past the external change delay (1 s)
        assert.equal(fixture.called('project.load').length, loads);

        e1.close();
        await fixture.waitFor(e2, 'editor-presence', message => message.editors.length === 0);
        await fixture.settle(e2);
        assert.deepEqual(fixture.env.presence.pop(), { type: 'editors', project: 3, editors: [] });
    });
});
