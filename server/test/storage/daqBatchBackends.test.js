'use strict';

// TASK-005 (docs/specs/021-horizontal-scaling): addDaqBatch on PostgreSQL, InfluxDB and QuestDB

const assert = require('node:assert/strict');
const http = require('node:http');
const Module = require('module');

const tag = (id, value, ts) => ({ id, name: id.toUpperCase(), value, timestamp: ts, daq: { enabled: true } });
const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

describe('addDaqBatch: PostgreSQL with a fake pool (021 TASK-005)', () => {
    class FakePool {
        constructor() { this.queries = []; FakePool.instances.push(this); }
        on() {}
        async query(text, params) { this.queries.push({ text, params }); return { rows: [] }; }
        async connect() {
            const pool = this;
            return { async query(arg, params) { pool.queries.push({ text: (arg && arg.text) || arg, params }); return { rows: [] }; }, release() {} };
        }
        async end() {}
    }
    FakePool.instances = [];
    let PostgreSQL, originalPg;

    beforeEach(() => {
        FakePool.instances = [];
        const pgPath = require.resolve('pg');
        originalPg = require.cache[pgPath];
        require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: FakePool, URL } };
        delete require.cache[require.resolve('../../runtime/storage/postgresql/index.js')];
        PostgreSQL = require('../../runtime/storage/postgresql/index.js');
    });
    afterEach(() => {
        const pgPath = require.resolve('pg');
        if (originalPg) {
            require.cache[pgPath] = originalPg;
        } else {
            delete require.cache[pgPath];
        }
        delete require.cache[require.resolve('../../runtime/storage/postgresql/index.js')];
    });

    it('writes all the entries in one unnest insert per table', async () => {
        const runtime = { project: { getDevices: () => ({
            d1: { id: 'd1', name: 'A', tags: {}, daqSettings: { tableName: 'plant_a' } },
            d2: { id: 'd2', name: 'B', tags: {} },
            d3: { id: 'd3', name: 'C', tags: {} }
        }) } };
        const storage = PostgreSQL.create({ daqstore: { url: 'postgres://localhost:5432', database: 'fuxa', credentials: { username: 'u', password: 'p' } } }, noopLogger, null, runtime);
        await new Promise(resolve => setTimeout(resolve, 20));
        const written = await storage.addDaqBatch([
            { tags: { t1: tag('t1', 1, 1000) }, deviceName: 'A', deviceId: 'd1', ts: 5 },
            { tags: { t2: tag('t2', true, 2000), t3: tag('t3', { a: 1 }, undefined) }, deviceName: 'B', deviceId: 'd2', ts: 7 },
            { tags: { t4: tag('t4', 4, 3000) }, deviceName: 'C', deviceId: 'd3', ts: 9 }
        ]);
        assert.equal(written, 4);
        const inserts = FakePool.instances[0].queries.filter(q => /INSERT INTO/.test(q.text));
        assert.equal(inserts.length, 2);
        assert.match(inserts[0].text, /^INSERT INTO plant_a .*unnest/);
        assert.deepEqual(inserts[0].params, [['t1'], ['T1'], ['d1'], ['A'], ['1'], ['1000']]);
        assert.match(inserts[1].text, /^INSERT INTO data /);
        assert.deepEqual(inserts[1].params, [['t2', 't3', 't4'], ['T2', 'T3', 'T4'], ['d2', 'd2', 'd3'], ['B', 'B', 'C'],
            ['1', '{"a":1}', '4'], ['2000', '7', '3000']]);
    });

    it('rejects when the database is not open, so the queue keeps the samples', async () => {
        const original = { connect: FakePool.prototype.connect, query: FakePool.prototype.query };
        FakePool.prototype.connect = async function () { throw new Error('refused'); };
        FakePool.prototype.query = async function () { throw new Error('refused'); };
        try {
            const storage = PostgreSQL.create({ daqstore: { url: 'postgres://localhost:5432', database: 'fuxa', credentials: { username: 'u', password: 'p' } } }, noopLogger, null, null);
            await new Promise(resolve => setTimeout(resolve, 20));
            await assert.rejects(storage.addDaqBatch([{ tags: { t1: tag('t1', 1, 1) }, deviceId: 'd1', ts: 1 }]));
        } finally {
            Object.assign(FakePool.prototype, original);
        }
    });
});

describe('addDaqBatch: PostgreSQL real database (021 TASK-005)', function () {
    const PG_URL = process.env.FUXA_TEST_PG;
    let pg, pool, PostgreSQL, storage;
    const table = `daqbatch_${process.pid}`;

    before(async function () {
        if (!PG_URL) {
            this.skip();
        }
        pg = require('pg');
        pool = new pg.Pool({ connectionString: PG_URL });
        delete require.cache[require.resolve('../../runtime/storage/postgresql/index.js')];
        PostgreSQL = require('../../runtime/storage/postgresql/index.js');
        const url = new URL(PG_URL);
        storage = PostgreSQL.create({ daqstore: {
            url: `postgres://${url.hostname}:${url.port}`, database: url.pathname.slice(1), tableName: table,
            credentials: { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }
        } }, noopLogger, null, { project: { getDevices: () => ({}) } });
        const deadline = Date.now() + 5000;
        for (;;) {
            try {
                await storage.addDaqBatch([]);
                break;
            } catch (err) {
                assert.ok(Date.now() < deadline, 'DAQ open');
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        }
    });

    after(async () => {
        if (pool) {
            await pool.query(`DROP TABLE IF EXISTS ${table}`);
            await pool.end();
        }
        storage && storage.close && await storage.close();
    });

    it('AC-4: stores the rows of the batch equal to the old path', async () => {
        storage.addDaqValues({ t1: tag('t1', 1, 1000), t2: tag('t2', 'x', 1000) }, 'A', 'd1');
        await new Promise(resolve => setTimeout(resolve, 200));
        await storage.addDaqBatch([{ tags: { t1: tag('t1', 1, 1000), t2: tag('t2', 'x', 1000) }, deviceName: 'A', deviceId: 'd1', ts: 1 }]);
        const rows = (await pool.query(`SELECT tagId, tagName, deviceId, deviceName, value, dt FROM ${table} ORDER BY id`)).rows;
        assert.equal(rows.length, 4);
        assert.deepEqual(rows.slice(0, 2), rows.slice(2, 4));
        assert.equal(Number(rows[0].dt), 1000);
    });
});

describe('addDaqBatch: InfluxDB (021 TASK-005)', function () {
    this.timeout(10000);
    for (const type of ['influxDB18', 'influxDB']) {
        it(`${type}: one write request for all the entries`, async () => {
            const requests = [];
            const server = http.createServer((req, res) => {
                let body = '';
                req.on('data', chunk => { body += chunk; });
                req.on('end', () => { requests.push({ url: req.url, body }); res.writeHead(204).end(); });
            });
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
            try {
                const storage = require('../../runtime/storage/influxdb').create({ daqstore: {
                    type, url: `http://127.0.0.1:${server.address().port}`, database: 'db', organization: 'o', bucket: 'b',
                    credentials: { username: 'u', password: '', token: 't' }
                } }, noopLogger);
                const written = await storage.addDaqBatch([
                    { tags: { t1: tag('t1', 1, 1700000000001) }, deviceName: 'A', deviceId: 'd1', ts: 1 },
                    { tags: { t2: tag('t2', 2, 1700000000002), t3: tag('t3', 3, 1700000000003) }, deviceName: 'B', deviceId: 'd2', ts: 1 }
                ]);
                assert.equal(written, 3);
                const writes = requests.filter(r => /write\?/.test(r.url));
                assert.equal(writes.length, 1);
                assert.equal(writes[0].body.trim().split('\n').length, 3);
            } finally {
                server.closeAllConnections();
                await new Promise(resolve => server.close(resolve));
            }
        });
    }
});

describe('addDaqBatch: QuestDB (021 TASK-005)', () => {
    function createQuestDb(senderOk) {
        const rows = [];
        let flushes = 0;
        let row;
        const sender = {
            table(name) { row = { table: name }; return this; },
            symbol(name, value) { row[name] = value; return this; },
            stringColumn(name, value) { row[name] = value; return this; },
            floatColumn(name, value) { row[name] = value; return this; },
            async at(timestamp) { rows.push({ ...row, timestamp }); },
            async flush() { flushes++; },
            async close() {}
        };
        const originalLoad = Module._load;
        const path = require.resolve('../../runtime/storage/questdb');
        delete require.cache[path];
        Module._load = function (request) {
            if (request === 'pg') {
                return { Pool: class { async query() { return { rows: [] }; } async end() {} } };
            }
            if (request === '@questdb/nodejs-client') {
                return { Sender: { async fromConfig() { if (!senderOk) { throw new Error('refused'); } return sender; } } };
            }
            return originalLoad.apply(this, arguments);
        };
        let storage;
        try {
            storage = require(path).create({ daqstore: {} }, noopLogger);
        } finally {
            Module._load = originalLoad;
            delete require.cache[path];
        }
        return { storage, rows, flushes: () => flushes };
    }

    it('writes the rows of all the entries with one flush', async () => {
        const ctx = createQuestDb(true);
        const written = await ctx.storage.addDaqBatch([
            { tags: { t1: tag('t1', 1, 1000) }, deviceName: 'A', deviceId: 'd1', ts: 1 },
            { tags: { t2: tag('t2', 2, undefined) }, deviceName: 'B', deviceId: 'd2', ts: 77 }
        ]);
        assert.equal(written, 2);
        assert.equal(ctx.flushes(), 1);
        assert.deepEqual(ctx.rows.map(r => [r.tag_id, r.device_id, r.timestamp]), [['t1', 'd1', 1000], ['t2', 'd2', 77]]);
        await ctx.storage.close();
    });

    it('rejects when QuestDB is not connected', async () => {
        const ctx = createQuestDb(false);
        await assert.rejects(ctx.storage.addDaqBatch([{ tags: { t1: tag('t1', 1, 1) }, deviceId: 'd1', ts: 1 }]), /not connected/);
        await ctx.storage.close();
    });
});
