'use strict';

// TASK-007 (docs/specs/003-editing-together, ADR-004): presence of the editors across the servers of a store, AC-10

const assert = require('node:assert/strict');
const presenceModule = require('../../runtime/live/presence');

/**
 * A server: its sockets (by project) and the editor-presence lists sent to its project rooms
 */
function makeServer(name, bus, clock) {
    const sockets = [];
    const sent = [];        // [projectId, editors]
    const live = {
        runningProject: () => ({ id: 3, name: 'a' }),
        forEachSocketInProject: (id, fn) => sockets.filter(socket => String(socket.projectId) === String(id)).forEach(fn),
        emitToProject: (id, event, data) => sent.push([id, data.editors])
    };
    const server = { name, sockets, sent };
    server.presence = presenceModule.create({
        live,
        heartbeatMs: 1000,
        ttlMs: 3000,
        now: () => clock.now,
        publish: (message) => bus.publish(name, message)
    });
    server.socket = (id, user, projectId = 3) => {
        const socket = { id, userId: user, projectId, connected: true };
        sockets.push(socket);
        return socket;
    };
    server.lastList = (projectId = 3) => {
        const lists = sent.filter(([id]) => String(id) === String(projectId));
        return lists.length ? lists[lists.length - 1][1] : undefined;
    };
    return server;
}

/**
 * The NOTIFY channel: every message reaches the other servers (not the sender), as JSON
 */
function makeBus() {
    const servers = [];
    const messages = [];
    return {
        servers,
        messages,
        publish(origin, message) {
            messages.push([origin, message]);
            const payload = JSON.parse(JSON.stringify(message));
            servers.filter(server => server.name !== origin).forEach(server => server.presence.onRemote(payload, origin));
        }
    };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

describe('Editor presence across servers (003 TASK-007)', () => {
    let clock, bus, s1, s2;

    beforeEach(() => {
        clock = { now: 1000000 };
        bus = makeBus();
        s1 = makeServer('S1', bus, clock);
        s2 = makeServer('S2', bus, clock);
        bus.servers.push(s1, s2);
    });

    afterEach(() => {
        s1.presence.stop();
        s2.presence.stop();
    });

    it('AC-10: an editor on S1 is seen on S2, until it leaves', async () => {
        const e1 = s1.socket('a1', 'bogdan');
        s2.socket('b1', 'ionut');
        s1.presence.set(e1, 'v1');
        await flush();
        assert.deepEqual(s2.lastList(), [{ id: 'a1', user: 'bogdan', viewId: 'v1' }]);

        s1.presence.leave(e1, 3);
        await flush();
        assert.deepEqual(s2.lastList(), []);
    });

    it('AC-10: the list of a room has the editors of both servers', async () => {
        const e1 = s1.socket('a1', 'bogdan');
        const e2 = s2.socket('b1', 'ionut');
        s1.presence.set(e1, 'v1');
        s2.presence.set(e2, 'v1');
        await flush();
        assert.deepEqual(s1.lastList().map(editor => editor.user).sort(), ['bogdan', 'ionut']);
        assert.deepEqual(s2.lastList().map(editor => editor.user).sort(), ['bogdan', 'ionut']);
    });

    it('the editors of another project are not in the list of the room', async () => {
        const e1 = s1.socket('a1', 'bogdan', 4);
        s1.presence.set(e1, 'v1');
        await flush();
        assert.deepEqual(s2.presence.list(3), []);
        assert.equal(s2.presence.list(4).length, 1);
    });

    it('AC-10: a server that stops without telling disappears after the expiry; the heartbeat keeps a live one', async () => {
        const e1 = s1.socket('a1', 'bogdan');
        s1.presence.set(e1, 'v1');
        await flush();
        clock.now += 2000;
        s1.presence.tick();         // heartbeat: S1 is still there
        await flush();
        clock.now += 2000;
        s2.presence.tick();
        assert.equal(s2.presence.list(3).length, 1);

        bus.servers.splice(bus.servers.indexOf(s1), 1);     // S1 is gone, no bye
        clock.now += 3000;
        s2.presence.tick();
        assert.deepEqual(s2.presence.list(3), []);
        assert.deepEqual(s2.lastList(), []);
    });

    it('bye drops the editors of the server at once', async () => {
        const e1 = s1.socket('a1', 'bogdan');
        s1.presence.set(e1, 'v1');
        await flush();
        await s1.presence.stop();
        await flush();
        assert.deepEqual(s2.presence.list(3), []);
        assert.deepEqual(s2.lastList(), []);
    });

    it('a server that starts asks the others for their editors (ready → request)', async () => {
        const e1 = s1.socket('a1', 'bogdan');
        s1.presence.set(e1, 'v1');
        await flush();
        const s3 = makeServer('S3', bus, clock);
        bus.servers.push(s3);
        assert.deepEqual(s3.presence.list(3), []);
        s3.presence.onRemote({ type: 'ready' });
        await flush();
        await flush();
        assert.deepEqual(s3.presence.list(3), [{ id: 'a1', user: 'bogdan', viewId: 'v1' }]);
        s3.presence.stop();
    });

    it('drops malformed remote editors and caps a message at 50 editors', () => {
        s2.presence.onRemote({ type: 'editors', project: 3, editors: [{ id: 'x' }, null, { id: 'y', viewId: 'v' }] }, 'S9');
        assert.deepEqual(s2.presence.list(3), [{ id: 'y', user: 'guest', viewId: 'v' }]);
        const many = Array.from({ length: 80 }, (_, i) => ({ id: 'e' + i, user: 'u', viewId: 'v' }));
        s2.presence.onRemote({ type: 'editors', project: 3, editors: many }, 'S8');
        assert.equal(s2.presence.list(3).length, 51);
        s2.presence.onRemote({ type: 'editors', project: 3, editors: many }, undefined);
        assert.equal(s2.presence.list(3).length, 51);
    });

    it('without publish (SQLite store) presence stays on the server', async () => {
        const sent = [];
        const local = presenceModule.create({
            live: {
                forEachSocketInProject: (id, fn) => fn({ id: 'a1', userId: 'u', projectId: 3, editingView: 'v1' }),
                emitToProject: (id, event, data) => sent.push(data)
            }
        });
        local.onRemote({ type: 'ready' });
        local.tick();
        assert.equal(sent.length, 0);
        assert.equal(await local.stop(), undefined);
    });
});
