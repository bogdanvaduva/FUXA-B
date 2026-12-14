'use strict';

// docs/specs/003-editing-together ADR-005: the check and the write of one project item are one after the other
// on every server of a PostgreSQL store (item lock). Two backends of the same schema act as two servers.
// Needs FUXA_TEST_PG.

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

/** A fresh instance of the backend module: its own pools, like another server */
function freshBackend() {
    delete require.cache[BACKEND];
    const backend = require(BACKEND);
    delete require.cache[BACKEND];
    return backend;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

(PG_URL ? describe : describe.skip)('Item lock across the servers of a PostgreSQL store (003 ADR-005)', function () {
    const logger = { info() {}, warn() {}, error() {} };
    const schema = 'itemlock_' + process.pid;
    let dir, a, b;

    before(async function () {
        this.timeout(30000);
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-itemlock-'));
        a = freshBackend();
        b = freshBackend();
        await a.init(pgSettings(schema, dir), logger);
        await b.init(pgSettings(schema, dir), logger);
    });

    after(async () => {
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

    it('the saves of one item on two servers run one after the other, and see the other write', async () => {
        const events = [];
        // check-then-write of the same item on both servers at the same time: the second one reads the first write
        const save = (backend, name, value) => backend.withItemLock(undefined, 'views:v1', async () => {
            events.push(`${name}-start`);
            const rows = await backend.getSection('views', 'v1');
            // getSection answers the value as JSON text (value::text)
            const before = rows && rows[0] ? JSON.parse(rows[0].value) : null;
            await sleep(150);
            await backend.setSection({ table: 'views', name: 'v1', value: value });
            events.push(`${name}-end`);
            return before;
        });
        const [seenA, seenB] = await Promise.all([save(a, 'a', { by: 'a' }), save(b, 'b', { by: 'b' })]);
        assert.ok(events.join() === 'a-start,a-end,b-start,b-end' || events.join() === 'b-start,b-end,a-start,a-end', events.join());
        const second = events[0] === 'a-start' ? seenB : seenA;
        assert.ok(second && (second.by === 'a' || second.by === 'b'), 'the second save reads the first write');
    });

    it('the saves of different items do not wait for each other', async () => {
        const events = [];
        const save = (backend, key) => backend.withItemLock(undefined, key, async () => {
            events.push(`${key}-start`);
            await sleep(150);
            events.push(`${key}-end`);
        });
        await Promise.all([save(a, 'views:x'), save(b, 'views:y')]);
        assert.deepEqual(events.slice(0, 2).sort(), ['views:x-start', 'views:y-start']);
    });

    it('a failing save releases the lock', async () => {
        await assert.rejects(a.withItemLock(undefined, 'views:z', async () => { throw new Error('boom'); }), /boom/);
        assert.equal(await b.withItemLock(undefined, 'views:z', async () => 5), 5);
    });
});
