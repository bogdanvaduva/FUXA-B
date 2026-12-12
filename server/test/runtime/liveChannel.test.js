'use strict';

/**
 * Live channel (runtime/live): project rooms, attach with the project permission, reattach on a project
 * switch, sends to the running project only. TASK-001 of docs/specs/001-project-live-updates.
 * Real socket.io server and browser clients, so the rooms are the real adapter's.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { Server } = require('socket.io');

const liveModule = require('../../runtime/live');

function loadBrowserClient() {
    const context = { WebSocket: require('ws'), setTimeout, clearTimeout, setInterval, clearInterval };
    const source = path.join(path.dirname(require.resolve('socket.io')), '../client-dist/socket.io.js');
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    return context.io;
}

function nextEvent(client, event, timeout = 2000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            client.off(event, handler);
            reject(new Error(`Timed out waiting for ${event}`));
        }, timeout);
        function handler(message) {
            clearTimeout(timer);
            client.off(event, handler);
            // the client runs in another realm: copy the message into this one for deepEqual
            resolve(message === undefined ? message : JSON.parse(JSON.stringify(message)));
        }
        client.on(event, handler);
    });
}

describe('live channel (runtime/live)', () => {
    let httpServer;
    let io;
    let connectClient;
    let url;
    let clients;
    let serverSockets;
    let logs;
    let env;            // the options the live channel reads: changed per test
    let live;

    before(async () => {
        httpServer = http.createServer();
        io = new Server(httpServer, { serveClient: false, transports: ['websocket'] });
        io.on('connection', socket => {
            socket.permission = Number(socket.handshake.query.permission);
            socket.admin = socket.handshake.query.admin === 'true';
            serverSockets.set(socket.handshake.query.name, socket);
        });
        await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
        url = `http://127.0.0.1:${httpServer.address().port}`;
        connectClient = loadBrowserClient();
    });

    after(async () => {
        io.close();
        await new Promise(resolve => httpServer.close(resolve));
    });

    beforeEach(() => {
        clients = [];
        serverSockets = new Map();
        logs = [];
        env = {
            secure: true,
            project: { id: 3, name: 'a' },
            permissions: { a: { groups: 4 }, b: null },
            failProject: false,
            failPermission: false,
        };
        live = liveModule.create();
        live.init({
            io,
            logger: { info: m => logs.push(['info', m]), warn: m => logs.push(['warn', m]), error: m => logs.push(['error', m]) },
            isSecure: () => env.secure,
            socketPermission: socket => socket.permission,
            isAdmin: socket => socket.admin,
            projectSource: async () => {
                if (env.failProject) {
                    throw new Error('store down');
                }
                return Object.assign({}, env.project);
            },
            projectPermission: async name => {
                if (env.failPermission) {
                    throw new Error('store down');
                }
                return env.permissions[name] === undefined ? null : env.permissions[name];
            },
        });
    });

    afterEach(() => {
        clients.forEach(client => client.disconnect());
        live.close();
    });

    // connect a client; resolves with { client, socket } once the server socket exists
    async function connect(name, permission, admin = false, extra = {}) {
        const client = connectClient(url, {
            transports: ['websocket'], forceNew: true, reconnection: false,
            query: Object.assign({ name, permission: String(permission), admin: String(admin) }, extra)
        });
        clients.push(client);
        await nextEvent(client, 'connect');
        for (let i = 0; i < 50 && !serverSockets.has(name); i++) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        return { client, socket: serverSockets.get(name) };
    }

    async function attach(entry) {
        const received = nextEvent(entry.client, 'project-access');
        const result = await live.attach(entry.socket);
        return { result, received: await received };
    }

    function rooms(socket) {
        return Array.from(socket.rooms).filter(room => room.startsWith('project:'));
    }

    // a send reaches the client (true) or not within a short wait (false)
    function receives(client, event, timeout = 150) {
        return nextEvent(client, event, timeout).then(() => true, () => false);
    }

    it('AC-1: grants a socket whose groups match the project permission', async () => {
        const entry = await connect('u4', 4);
        const { result, received } = await attach(entry);
        assert.deepEqual(received, { id: 3, name: 'a', granted: true });
        assert.deepEqual(result, received);
        assert.deepEqual(rooms(entry.socket), ['project:3']);
        assert.equal(entry.socket.projectId, 3);
    });

    it('AC-2: denies a socket whose groups do not match', async () => {
        const entry = await connect('u2', 2);
        const { received } = await attach(entry);
        assert.deepEqual(received, { id: 3, name: 'a', granted: false, reason: 'forbidden' });
        assert.deepEqual(rooms(entry.socket), []);
        assert.equal(entry.socket.projectId, null);
        assert.equal(entry.socket.projectRoom, null);
    });

    it('AC-3: grants an admin, and everyone when security is off', async () => {
        const admin = await connect('admin', 2, true);
        assert.equal((await attach(admin)).received.granted, true);
        env.secure = false;
        const anyone = await connect('anyone', 0);
        assert.equal((await attach(anyone)).received.granted, true);
        assert.deepEqual(rooms(anyone.socket), ['project:3']);
    });

    it('AC-4: a guest may access an unrestricted project, not a restricted one', async () => {
        env.project = { id: 7, name: 'b' };
        const guest = await connect('guest', 0);
        assert.equal((await attach(guest)).received.granted, true);
        env.project = { id: 3, name: 'a' };
        await live.reattachAll();
        assert.equal(guest.socket.projectRoom, null);
        assert.deepEqual(rooms(guest.socket), []);
    });

    it('AC-5: project not available: denied with security on, room project:none with security off', async () => {
        env.failProject = true;
        const secured = await connect('s', 4);
        assert.deepEqual((await attach(secured)).received, { id: null, name: '', granted: false, reason: 'unavailable' });
        assert.deepEqual(rooms(secured.socket), []);

        env.secure = false;
        const open = await connect('o', 0);
        assert.deepEqual((await attach(open)).received, { id: null, name: '', granted: true });
        assert.deepEqual(rooms(open.socket), ['project:none']);
        const got = receives(open.client, 'x');
        live.emitToRunning('x', 1);
        assert.equal(await got, true);
    });

    it('AC-5: permission not available: denied with unavailable', async () => {
        env.failPermission = true;
        const entry = await connect('u4', 4);
        assert.deepEqual((await attach(entry)).received, { id: 3, name: 'a', granted: false, reason: 'unavailable' });
    });

    it('AC-6: reads the project permission again on every attach', async () => {
        const entry = await connect('u4', 4);
        assert.equal((await attach(entry)).received.granted, true);
        env.permissions.a = { groups: 8 };
        assert.equal((await attach(entry)).received.granted, false);
        assert.deepEqual(rooms(entry.socket), []);
    });

    it('AC-7: reattachAll moves the allowed sockets to the new project and denies the others', async () => {
        const u4 = await connect('u4', 4);
        const u8 = await connect('u8', 8);
        await attach(u4);
        await attach(u8);
        assert.equal(u8.socket.projectRoom, null);

        env.project = { id: 5, name: 'c' };
        env.permissions.c = { groups: 8 };
        const got4 = nextEvent(u4.client, 'project-access');
        const got8 = nextEvent(u8.client, 'project-access');
        await live.reattachAll();
        assert.deepEqual(await got4, { id: 5, name: 'c', granted: false, reason: 'forbidden' });
        assert.deepEqual(await got8, { id: 5, name: 'c', granted: true });
        assert.deepEqual(rooms(u4.socket), []);
        assert.deepEqual(rooms(u8.socket), ['project:5']);
        assert.deepEqual(live.runningProject(), { id: 5, name: 'c' });
        assert.ok(logs.some(([level, m]) => level === 'info' && m.includes("'c' (5) attached 1, denied 1")));
    });

    it('AC-8: whenAttached waits for the attach in progress', async () => {
        const u4 = await connect('u4', 4);
        const u2 = await connect('u2', 2);
        assert.equal(await live.whenAttached(u4.socket), false, 'never attached');
        live.attach(u4.socket);
        live.attach(u2.socket);
        assert.equal(await live.whenAttached(u4.socket), true);
        assert.equal(await live.whenAttached(u2.socket), false);
    });

    it('AC-9: sends to the running project only; emitToAll reaches everyone', async () => {
        const u4 = await connect('u4', 4);
        const u2 = await connect('u2', 2);
        await attach(u4);
        await attach(u2);

        let got4 = receives(u4.client, 'x');
        let got2 = receives(u2.client, 'x');
        live.emitToRunning('x', 1);
        assert.equal(await got4, true);
        assert.equal(await got2, false);

        got4 = receives(u4.client, 'y');
        live.emitToProject(3, 'y', 1);
        assert.equal(await got4, true);

        got4 = receives(u4.client, 'z');
        got2 = receives(u2.client, 'z');
        live.emitToProject(null, 'z', 1);
        live.emitToProject(undefined, 'z', 1);
        assert.equal(await got4, false);
        assert.equal(await got2, false);

        const visited = [];
        live.forEachSocketInRunning(socket => visited.push(socket.handshake.query.name));
        live.forEachSocketInProject(3, socket => visited.push('p3:' + socket.handshake.query.name));
        assert.deepEqual(visited, ['u4', 'p3:u4']);

        got4 = receives(u4.client, 'heartbeat');
        got2 = receives(u2.client, 'heartbeat');
        live.emitToAll('heartbeat', {});
        assert.equal(await got4, true);
        assert.equal(await got2, true);
    });

    it('AC-10: countByProject counts the sockets per project room', async () => {
        const entries = [await connect('a1', 4), await connect('a2', 4), await connect('a3', 4), await connect('d1', 2)];
        for (const entry of entries) {
            await attach(entry);
        }
        assert.deepEqual(live.countByProject(), {
            running: { id: 3, name: 'a' },
            projects: [{ id: 3, name: 'a', connections: 3 }],
            unattached: 1,
            total: 4
        });
    });

    it('AC-11: a throwing callback does not stop the others', async () => {
        const entries = [await connect('a1', 4), await connect('a2', 4)];
        for (const entry of entries) {
            await attach(entry);
        }
        const visited = [];
        live.forEachSocketInRunning(socket => {
            visited.push(socket.handshake.query.name);
            if (visited.length === 1) {
                throw new Error('bad subscription');
            }
        });
        assert.equal(visited.length, 2);
        assert.ok(logs.some(([level, m]) => level === 'error' && m.includes('bad subscription')));
    });

    it('nothing is sent before a project is known with security on', async () => {
        const u4 = await connect('u4', 4);
        const got = receives(u4.client, 'x');
        live.emitToRunning('x', 1);
        assert.equal(await got, false);
        assert.deepEqual(live.countByProject().projects, []);
    });

    describe('requested project (002 TASK-004)', () => {
        let others;     // project runtimes: name -> { id, name }

        beforeEach(() => {
            others = { b: { id: 4, name: 'b' } };
            env.permissions.b = { groups: 8 };
            live.init({
                io,
                logger: { info() {}, warn() {}, error() {} },
                isSecure: () => env.secure,
                socketPermission: socket => socket.permission,
                isAdmin: socket => socket.admin,
                projectSource: async () => Object.assign({}, env.project),
                projectPermission: async name => env.permissions[name] === undefined ? null : env.permissions[name],
                requestedProject: socket => socket.handshake.query.project,
                resolveProject: async name => others[name] ? Object.assign({}, others[name]) : null,
                projectName: id => Object.values(others).find(p => p.id === id)?.name
            });
        });

        it('attaches a socket to the running project it names, with that project permission', async () => {
            const entry = await connect('b8', 8, false, { project: 'b' });
            const { received } = await attach(entry);
            assert.deepEqual(received, { id: 4, name: 'b', granted: true });
            assert.deepEqual(rooms(entry.socket), ['project:4']);
            assert.equal(entry.socket.projectId, 4);
            const got = receives(entry.client, 'v');
            live.emitToProject(4, 'v', 1);
            assert.equal(await got, true);
            const notOpen = receives(entry.client, 'w');
            live.emitToRunning('w', 1);
            assert.equal(await notOpen, false);
            assert.deepEqual(live.countByProject().projects, [{ id: 4, name: 'b', connections: 1 }]);
        });

        it('denies a socket outside the permission of the project it names', async () => {
            const entry = await connect('b4', 4, false, { project: 'b' });
            const { received } = await attach(entry);
            assert.deepEqual(received, { id: 4, name: 'b', granted: false, reason: 'forbidden' });
            assert.deepEqual(rooms(entry.socket), []);
        });

        it('tells a socket that the project it names does not run', async () => {
            const entry = await connect('c', 4, true, { project: 'c' });
            const { received } = await attach(entry);
            assert.deepEqual(received, { id: null, name: 'c', granted: false, reason: 'not-running' });
            assert.deepEqual(rooms(entry.socket), []);
            assert.equal(await live.whenAttached(entry.socket), false);
        });

        it('a socket that names the open project, or none, is attached to the open project', async () => {
            const named = await connect('a', 4, false, { project: 'a' });
            const none = await connect('n', 4);
            assert.deepEqual((await attach(named)).received, { id: 3, name: 'a', granted: true });
            assert.deepEqual((await attach(none)).received, { id: 3, name: 'a', granted: true });
        });

        it('reattach after the project runtime stopped tells not-running', async () => {
            const entry = await connect('b8', 8, false, { project: 'b' });
            await attach(entry);
            delete others.b;
            const received = nextEvent(entry.client, 'project-access');
            await live.reattachAll();
            assert.deepEqual(await received, { id: null, name: 'b', granted: false, reason: 'not-running' });
            assert.deepEqual(rooms(entry.socket), []);
        });
    });
});
