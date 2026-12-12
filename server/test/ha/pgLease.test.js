'use strict';

// TASK-001 (docs/specs/004-high-availability): the lease upsert on a real PostgreSQL.
// Skipped unless FUXA_TEST_PG=postgres://user:password@host:port/database is set.

const assert = require('node:assert/strict');
const pgLease = require('../../runtime/ha/pg-lease');

const PG_URL = process.env.FUXA_TEST_PG;

(PG_URL ? describe : describe.skip)('High availability lease on PostgreSQL (004 TASK-001)', function () {
    this.timeout(20000);
    let a, b, settings;

    before(async () => {
        const url = new URL(PG_URL);
        const schema = 'ha_test_' + process.pid;
        settings = { storage: { type: 'postgres', postgres: {
            host: url.hostname, port: Number(url.port), database: url.pathname.substring(1),
            user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema
        } } };
        const { Client } = require('pg');
        const client = new Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
        await client.end();
        a = pgLease.create({ settings, logger: console });
        b = pgLease.create({ settings, logger: console });
    });

    after(async () => {
        const { Client } = require('pg');
        const client = new Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`DROP SCHEMA IF EXISTS ${settings.storage.postgres.schema} CASCADE`);
        await client.end();
        await a.close();
        await b.close();
    });

    it('gives the lease to one owner, renews it, and lets another take it after expiry or release', async () => {
        const first = await a.claim(1, 'node-a', 1);
        assert.equal(first.mine, true);
        const other = await b.claim(1, 'node-b', 1);
        assert.deepEqual([other.mine, other.owner], [false, 'node-a']);
        assert.equal((await a.claim(1, 'node-a', 1)).mine, true);         // renewal
        await new Promise(resolve => setTimeout(resolve, 1300));
        const taken = await b.claim(1, 'node-b', 30);
        assert.deepEqual([taken.mine, taken.owner], [true, 'node-b']);
        assert.equal((await a.claim(1, 'node-a', 30)).mine, false);
        await b.release('node-b');
        assert.equal(await a.get(1), null);
        assert.equal((await a.claim(1, 'node-a', 30)).mine, true);
        // another project is independent
        assert.equal((await b.claim(2, 'node-b', 30)).mine, true);
    });

    it('concurrent claims: exactly one wins', async () => {
        const results = await Promise.all([a.claim(9, 'node-a', 30), b.claim(9, 'node-b', 30)]);
        assert.equal(results.filter(r => r.mine).length, 1);
    });
});
