'use strict';

// spec 021 TASK-021, TASK-022 (data-model §1): the control plane of the scaled mode, the same contract on the
// in-memory implementation (test/helpers/memory-control.js) and on PostgreSQL (runtime/scale/control.js, with
// FUXA_TEST_PG). Expiry is checked with 1 s leases on PostgreSQL (database clock) and a moved clock in memory.

const assert = require('node:assert/strict');
const controlModule = require('../../runtime/scale/control');
const { memoryControl } = require('../helpers/memory-control');

const PG_URL = process.env.FUXA_TEST_PG;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function contract(name, setup) {
    describe(name, function () {
        this.timeout(20000);
        let ctx;
        beforeEach(async () => { ctx = await setup(); });
        afterEach(async () => { await ctx.teardown(); });

        it('claim, renew, release and epoch (data-model §1)', async () => {
            const c = ctx.control;
            assert.equal(await c.claimShard(1, 'd:a', 'w1', 15), 1);
            assert.equal(await c.claimShard(1, 'd:a', 'w2', 15), null, 'held by w1');
            assert.equal(await c.claimShard(1, 'd:a', 'w1', 15), 1, 'mine again: same epoch');
            assert.deepEqual(await c.renewShards('w1', 15), [{ projectId: 1, shard: 'd:a', epoch: 1 }]);
            assert.deepEqual(await c.renewShards('w2', 15), []);
            await c.releaseShard(1, 'd:a', 'w2');           // not the owner: nothing
            assert.equal(await c.claimShard(1, 'd:a', 'w2', 15), null);
            await c.releaseShard(1, 'd:a', 'w1');
            assert.equal(await c.claimShard(1, 'd:a', 'w2', 15), 2, 'new owner: epoch + 1');
            const leases = await c.shardLeases();
            assert.deepEqual(leases.map(l => [l.projectId, l.shard, l.owner, l.epoch, l.valid]), [[1, 'd:a', 'w2', 2, true]]);
        });

        it('an expired lease is taken by another worker and no longer renewed by its old owner', async () => {
            const c = ctx.control;
            assert.equal(await c.claimShard(2, 'gw:g1', 'w1', 1), 1);
            await ctx.elapse(1500);
            assert.deepEqual(await c.renewShards('w1', 1), [], 'expired: lost');
            assert.equal(await c.claimShard(2, 'gw:g1', 'w2', 15), 2);
            assert.equal((await c.shardLeases()).find(l => l.shard === 'gw:g1').owner, 'w2');
        });

        it('nodes: heartbeat, alive within the time, removed on stop', async () => {
            const c = ctx.control;
            await c.heartbeat({ node: 'f1', role: 'front', startedAt: Date.now(), projects: [{ id: 1, name: 'p' }], settingsKey: 'k', health: { a: 1 }, gateways: ['g1'] });
            await c.heartbeat({ node: 'w1', role: 'worker', startedAt: Date.now(), projects: [], settingsKey: 'k', health: {}, gateways: [] });
            let nodes = await c.nodes(60);
            assert.deepEqual(nodes.map(n => [n.node, n.role, n.alive]), [['f1', 'front', true], ['w1', 'worker', true]]);
            assert.deepEqual(nodes[0].projects, [{ id: 1, name: 'p' }]);
            assert.deepEqual(nodes[0].gateways, ['g1']);
            await ctx.elapse(1500);
            nodes = await c.nodes(1);
            assert.deepEqual(nodes.map(n => n.alive), [false, false], 'not seen within 1 s');
            await c.removeNode('f1');
            assert.deepEqual((await c.nodes(60)).map(n => n.node), ['w1']);
        });

        it('assignments keep moved_at unless the target moved', async () => {
            const c = ctx.control;
            await c.saveAssignments([{ projectId: 1, shard: 'd:a', target: 'w1', weight: 10, moved: true }]);
            await ctx.elapse(1200);
            await c.saveAssignments([{ projectId: 1, shard: 'd:a', target: 'w1', weight: 12, moved: false }]);
            let rows = await c.assignments();
            assert.equal(rows[0].weight, 12);
            assert.ok(rows[0].ageSec >= 1, 'age kept');
            await c.saveAssignments([{ projectId: 1, shard: 'd:a', target: 'w2', weight: 12, moved: true }]);
            rows = await c.assignments();
            assert.equal(rows[0].target, 'w2');
            assert.ok(rows[0].ageSec < 1, 'moved: age reset');
            await c.claimShard(1, 'd:a', 'w2', 15);
            await c.deleteShards([{ projectId: 1, shard: 'd:a' }]);
            assert.deepEqual(await c.assignments(), []);
            assert.deepEqual(await c.shardLeases(), []);
        });

        it('project lease: one holder, taken after expiry, released', async () => {
            const c = ctx.control;
            assert.equal((await c.claimProject(1, 'w1', 1)).mine, true);
            const other = await c.claimProject(1, 'w2', 1);
            assert.deepEqual([other.mine, other.owner], [false, 'w1']);
            await ctx.elapse(1500);
            assert.equal((await c.claimProject(1, 'w2', 15)).mine, true);
            assert.deepEqual((await c.projectLeases()).map(l => [l.projectId, l.owner, l.valid]), [[1, 'w2', true]]);
            await c.releaseProject(1, 'w2');
            assert.deepEqual(await c.projectLeases(), []);
        });
    });
}

contract('Scaled mode control plane in memory (spec 021 TASK-021, TASK-022)', async () => {
    const clock = { now: 1000000 };
    return { control: memoryControl(clock), elapse: async (ms) => { clock.now += ms; }, teardown: async () => {} };
});

(PG_URL ? contract : describe.skip)('Scaled mode control plane on PostgreSQL (spec 021 TASK-021, TASK-022)', async () => {
    const url = new URL(PG_URL);
    const schema = 'scale_test_' + process.pid + '_' + Math.floor(Math.random() * 1e6);
    const settings = { storage: { type: 'postgres', postgres: {
        host: url.hostname, port: Number(url.port), database: url.pathname.substring(1),
        user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema
    } } };
    const { Client } = require('pg');
    const admin = new Client({ connectionString: PG_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await admin.end();
    const control = controlModule.create({ settings, logger: quiet });
    await control.init();
    return {
        control,
        elapse: (ms) => sleep(ms),
        teardown: async () => {
            await control.close();
            const client = new Client({ connectionString: PG_URL });
            await client.connect();
            await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
            await client.end();
        }
    };
});

(PG_URL ? describe : describe.skip)('Scaled mode ↔ high availability on one PostgreSQL store (spec 021 TASK-027, AC-18)', function () {
    this.timeout(20000);
    const pgLease = require('../../runtime/ha/pg-lease');
    let settings, schema;

    before(async () => {
        const url = new URL(PG_URL);
        schema = 'scale_upgrade_' + process.pid;
        settings = { storage: { type: 'postgres', postgres: {
            host: url.hostname, port: Number(url.port), database: url.pathname.substring(1),
            user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema
        } } };
        const { Client } = require('pg');
        const client = new Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
        // a project table of the store, as the project storage has it
        await client.query(`CREATE TABLE ${schema}.views (project_id integer, name text, value text)`);
        await client.query(`INSERT INTO ${schema}.views VALUES (1, 'main', '{"a":1}')`);
        await client.end();
    });

    after(async () => {
        const { Client } = require('pg');
        const client = new Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await client.end();
    });

    async function tables() {
        const { Client } = require('pg');
        const client = new Client({ connectionString: PG_URL });
        await client.connect();
        try {
            const rows = (await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1`, [schema])).rows;
            const views = (await client.query(`SELECT * FROM ${schema}.views`)).rows;
            return { names: rows.map(r => r.table_name), views };
        } finally {
            await client.end();
        }
    }

    it('HA pair → scaled → HA pair: the lease row is shared, only fuxa_ tables are added, the project data is unchanged', async () => {
        const before = await tables();
        // active/standby pair
        const ha = pgLease.create({ settings, logger: quiet });
        assert.equal((await ha.claim(1, 'srv-a', 15)).mine, true);
        await ha.release('srv-a');                  // clean stop for the upgrade
        // scaled mode: the project worker takes the same row
        const control = controlModule.create({ settings, logger: quiet });
        assert.equal((await control.claimProject(1, 'w1', 15)).mine, true);
        assert.equal((await ha.claim(1, 'srv-a', 15)).mine, false, 'a stray HA server waits for the project worker');
        await control.releaseProject(1, 'w1');      // clean stop of the scaled installation
        await control.close();
        // back to an active/standby pair
        assert.equal((await ha.claim(1, 'srv-b', 15)).mine, true);
        await ha.release('srv-b');
        await ha.close();
        const after = await tables();
        assert.deepEqual(after.views, before.views, 'project data unchanged');
        const added = after.names.filter(n => !before.names.includes(n));
        assert.deepEqual(added.sort(), ['fuxa_ha_lease', 'fuxa_nodes', 'fuxa_shard_assignment', 'fuxa_shard_lease']);
    });
});
