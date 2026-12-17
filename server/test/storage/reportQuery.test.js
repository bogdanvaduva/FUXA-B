'use strict';

// spec 028 TASK-002: the read-only SQL runners take bound values and a time limit for chart loads;
// without options they run as before

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3');
const sqlLimits = require('../../runtime/storage/sql-limits');
const daqstorage = require('../../runtime/storage/daqstorage');
const SqliteDB = require('../../runtime/storage/sqlite');
const reportParams = require('../../runtime/project/report-params');

const ENDLESS = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) AS n FROM c';
const logger = { info() {}, warn() {}, error() {}, debug() {} };

describe('Report queries: bound values and time limit (spec 028)', function () {
    this.timeout(20000);

    describe('sql-limits', function () {
        it('binds the values and stops a query at the time limit', async function () {
            const db = new sqlite3.Database(':memory:');
            try {
                assert.deepEqual(await sqlLimits.sqliteAll(db, 'SELECT ?1 AS a, ?2 AS b, ?1 AS c', { params: ['x', 2] }), [{ a: 'x', b: 2, c: 'x' }]);
                const started = Date.now();
                await assert.rejects(sqlLimits.sqliteAll(db, ENDLESS, { timeoutMs: 200 }), err => err.code === 'timeout' && /stopped after 0.2 s/.test(err.message));
                assert.ok(Date.now() - started < 5000);
            } finally {
                db.close();
            }
        });

        it('PostgreSQL helpers: the smaller timeout, the values only when given, the cancel error as timeout', function () {
            assert.equal(sqlLimits.pgStatementTimeout(30000, { timeoutMs: 15000 }), 15000);
            assert.equal(sqlLimits.pgStatementTimeout(5000, { timeoutMs: 15000 }), 5000);
            assert.equal(sqlLimits.pgStatementTimeout(5000), 5000);
            assert.deepEqual(sqlLimits.pgQuery('SELECT 1'), { text: 'SELECT 1', queryMode: 'extended' });
            assert.deepEqual(sqlLimits.pgQuery('SELECT $1', { params: [1] }), { text: 'SELECT $1', queryMode: 'extended', values: [1] });
            assert.equal(sqlLimits.pgError(Object.assign(new Error('canceling statement'), { code: '57014' }), 1000).code, 'timeout');
            const other = new Error('syntax');
            assert.equal(sqlLimits.pgError(other, 1000), other);
        });
    });

    describe('daqstorage.queryTables (FUXA Project DB, SQLite)', function () {
        const tables = { tags: [3, 1, 2].map(n => ({ id: 't' + n, name: 'Tag ' + n, value: n, deviceName: n === 2 ? 'P-2' : 'P-1' })) };

        it('binds the compiled parameters', async function () {
            const q = reportParams.compile('SELECT id FROM tags WHERE deviceName = @device ORDER BY id', { device: 'P-1' }, 'sqlite');
            assert.deepEqual(await daqstorage.queryTables(tables, q.text, { params: q.params }), [{ id: 't1' }, { id: 't3' }]);
        });

        it('an injection value is only compared, the tables stay', async function () {
            const q = reportParams.compile('SELECT id FROM tags WHERE deviceName = @device', { device: "'; DROP TABLE tags; --" }, 'sqlite');
            assert.deepEqual(await daqstorage.queryTables(tables, q.text, { params: q.params }), []);
        });

        it('cut by the wrapped limit, in the order of the line', async function () {
            const text = reportParams.wrapLimit('SELECT id FROM tags ORDER BY id DESC;', 2);
            assert.deepEqual(await daqstorage.queryTables(tables, text, { params: [] }), [{ id: 't3' }, { id: 't2' }]);
        });

        it('stops at the time limit', async function () {
            await assert.rejects(daqstorage.queryTables(tables, ENDLESS, { timeoutMs: 200 }), err => err.code === 'timeout');
        });

        it('without options it runs as before', async function () {
            assert.deepEqual(await daqstorage.queryTables(tables, 'SELECT count(*) AS n FROM tags'), [{ n: 3 }]);
        });
    });

    describe('FUXA App DB and the SQLite DAQ storage', function () {
        let workDir, storage, node;

        before(async function () {
            workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-report-query-'));
            const runtime = {
                project: { getDevices: () => ({ d1: { id: 'd1', name: 'PLC', type: 'ModbusTCP', tags: {} } }) },
                devices: { getDevicesStatus: () => ({}), getDevicesValues: () => ({}) }
            };
            storage = daqstorage.create();
            storage.init({ workDir }, logger, runtime);

            // a SQLite DAQ storage of a device with a few values
            const exec = (db, sql) => new Promise((resolve, reject) => db.exec(sql, err => err ? reject(err) : resolve()));
            const close = db => new Promise((resolve, reject) => db.close(err => err ? reject(err) : resolve()));
            const map = new sqlite3.Database(path.join(workDir, 'daq-map_dev.db'));
            await exec(map, "CREATE TABLE data (mapid INTEGER PRIMARY KEY, id TEXT, name TEXT, type TEXT); INSERT INTO data VALUES (1, 't1', 'Flow', 'number');");
            await close(map);
            const data = new sqlite3.Database(path.join(workDir, 'daq-data_dev_.db'));
            await exec(data, 'CREATE TABLE data (dt INTEGER, id INTEGER, value TEXT); INSERT INTO data VALUES (1000, 1, 5), (2000, 1, 6), (3000, 1, 7);');
            await close(data);
            let ready;
            const started = new Promise(resolve => { ready = resolve; });
            let count = 0;
            node = SqliteDB.create({ dbDir: workDir, daqTokenizer: 0 }, {
                info(message) {
                    if (message.includes('connected-to-data') || message.includes('load-map successful')) {
                        if (++count === 2) ready();
                    }
                }, error() {}, warn() {}
            }, 'dev', { setValues() {} });
            await started;
        });

        after(async function () {
            if (node) {
                await node.close();
            }
            await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
        });

        it('App DB: bound values and time limit', async function () {
            assert.deepEqual(await storage.querySql('@app', 'SELECT name FROM devices WHERE name = ?1', { params: ['PLC'] }), [{ name: 'PLC' }]);
            await assert.rejects(storage.querySql('@app', ENDLESS, { timeoutMs: 200 }), err => err.code === 'timeout');
            assert.deepEqual(await storage.querySql('@app', 'SELECT count(*) AS n FROM devices'), [{ n: 1 }]);
        });

        it('DAQ storage: the period of the chart as bound values', async function () {
            const q = reportParams.compile('SELECT d.dt, d.value FROM data d JOIN map.data m ON m.mapid = d.id WHERE d.dt >= @from_ms AND d.dt < @to_ms ORDER BY d.dt',
                reportParams.periodValues(1500, 3000, 'sqlite'), 'sqlite');
            assert.deepEqual(await node.query(q.text, { params: q.params, timeoutMs: 5000 }), [{ dt: 2000, value: '6' }]);
            await assert.rejects(node.query(ENDLESS, { timeoutMs: 200 }), err => err.code === 'timeout');
            assert.equal((await node.query('SELECT count(*) AS n FROM data'))[0].n, 3);
        });

        it('the SQL dialect of a storage', function () {
            assert.equal(storage.sqlDialect('@project-pg'), 'postgres');
            assert.equal(storage.sqlDialect('@project'), 'sqlite');
            assert.equal(storage.sqlDialect('@app'), 'sqlite');
            assert.equal(storage.sqlDialect('unknown'), 'sqlite');
        });
    });
});
