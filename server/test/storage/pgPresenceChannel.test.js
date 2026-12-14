'use strict';

// TASK-007 (docs/specs/003-editing-together, ADR-004): presence messages over the PostgreSQL NOTIFY channel
// fuxa_presence between two backends of the same schema (two servers). Needs FUXA_TEST_PG.

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PG_URL = process.env.FUXA_TEST_PG;
const BACKEND = require.resolve('../../runtime/project/storage/postgres');

function pgSettings(schema, workDir) {
    const url = new URL(PG_URL);
    return {
        workDir: workDir,
        appDir: workDir,
        storage: {
            type: 'postgres',
            postgres: {
                host: url.hostname,
                port: Number(url.port) || 5432,
                database: decodeURIComponent(url.pathname.replace(/^\//, '')) || 'fuxa',
                user: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password),
                schema: schema,
                maxPoolSize: 2
            }
        }
    };
}

/** A fresh instance of the backend module: its own pool, listener and instance id, like another server */
function freshBackend() {
    delete require.cache[BACKEND];
    const backend = require(BACKEND);
    delete require.cache[BACKEND];
    return backend;
}

function waitFor(list, predicate, timeout = 5000) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const check = () => {
            const found = list.find(predicate);
            if (found) {
                resolve(found);
            } else if (Date.now() - start > timeout) {
                reject(new Error('timeout'));
            } else {
                setTimeout(check, 20);
            }
        };
        check();
    });
}

(PG_URL ? describe : describe.skip)('Presence channel over PostgreSQL NOTIFY (003 TASK-007)', function () {
    const logger = { info() {}, warn() {}, error() {} };
    const schema = 'presence_' + process.pid;
    let dir, a, b, gotA, gotB;

    before(async function () {
        this.timeout(30000);
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-presence-'));
        a = freshBackend();
        b = freshBackend();
        await a.init(pgSettings(schema, dir), logger);
        await b.init(pgSettings(schema, dir), logger);
        gotA = [];
        gotB = [];
        a.listenPresence((message, origin) => gotA.push({ presence: message, origin }));
        b.listenPresence((message, origin) => gotB.push({ presence: message, origin }));
        await waitFor(gotA, change => change.presence.type === 'ready');
        await waitFor(gotB, change => change.presence.type === 'ready');
    });

    after(async () => {
        a && a.listenPresence(null);
        b && b.listenPresence(null);
        a && a.close();
        if (b) {
            try {
                const { Pool } = require('pg');
                const pool = new Pool({ connectionString: PG_URL });
                await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
                await pool.end();
            } catch (err) { /* cleanup only */ }
            b.close();
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('a message of one server reaches the other, with its origin, and not itself', async () => {
        const message = { type: 'editors', project: 3, editors: [{ id: 's1', user: 'bogdan', viewId: 'v1' }] };
        assert.equal(await a.notifyPresence(message), true);
        const received = await waitFor(gotB, change => change.presence.type === 'editors');
        assert.deepEqual(received.presence, message);
        assert.equal(typeof received.origin, 'string');
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(gotA.filter(change => change.presence.type === 'editors').length, 0);
    });

    it('a presence message does not reach the project change listener', async () => {
        const changes = [];
        b.listen(change => changes.push(change));
        await new Promise(resolve => setTimeout(resolve, 300));
        await a.notifyPresence({ type: 'request' });
        await waitFor(gotB, change => change.presence.type === 'request');
        await new Promise(resolve => setTimeout(resolve, 200));
        b.listen(null);
        assert.deepEqual(changes, []);
    });

    it('the presence listener keeps running after listen(null)', async () => {
        const count = gotB.length;
        await a.notifyPresence({ type: 'request' });
        const start = Date.now();
        while (gotB.length === count && Date.now() - start < 5000) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.equal(gotB[gotB.length - 1].presence.type, 'request');
    });

    it('refuses a message above the NOTIFY payload limit', async () => {
        const editors = Array.from({ length: 200 }, (_, i) => ({ id: 'socket-' + i, user: 'user-' + i, viewId: 'v'.repeat(40) }));
        assert.equal(await a.notifyPresence({ type: 'editors', project: 3, editors }), false);
    });
});
