'use strict';

/**
 * PostgreSQL DAQ: per-device table (`device.daqSettings.tableName`) overrides the app-level
 * DAQ table (`settings.daqstore.tableName`, default 'data'); per-project `_p_<name>` suffix kept.
 */

const Module = require('module');

describe('PostgreSQL DAQ per-device table', function () {
    let expect;
    let originalPgCache;

    before(async function () {
        expect = (await import('chai')).expect;
    });

    class FakePool {
        constructor(config) {
            this.config = config;
            this.queries = [];
            FakePool.instances.push(this);
        }
        on() {}
        async query(text, params) {
            this.queries.push({ text, params });
            return { rows: [] };
        }
        async connect() {
            const pool = this;
            return {
                async query(arg, params) { pool.queries.push({ text: (arg && arg.text) || arg, params }); return { rows: [] }; },
                release() {},
            };
        }
        async end() {}
    }
    FakePool.instances = [];

    let PostgreSQL;

    beforeEach(function () {
        FakePool.instances = [];
        const pgPath = require.resolve('pg');
        originalPgCache = require.cache[pgPath];
        require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: FakePool, URL } };
        // re-require postgresql with stubbed pg
        const pgModulePath = require.resolve('../../runtime/storage/postgresql/index.js');
        delete require.cache[pgModulePath];
        PostgreSQL = require('../../runtime/storage/postgresql/index.js');
    });

    afterEach(function () {
        const pgPath = require.resolve('pg');
        if (originalPgCache) {
            require.cache[pgPath] = originalPgCache;
        } else {
            delete require.cache[pgPath];
        }
    });

    const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

    function makeSettings(extra = {}) {
        return {
            daqstore: {
                url: 'postgres://localhost:5432',
                database: 'fuxa',
                credentials: { username: 'u', password: 'p' },
                ...extra,
            },
        };
    }

    async function makeStorage(settings, runtime) {
        const storage = PostgreSQL.create(settings, noopLogger, null, runtime);
        await new Promise(resolve => setTimeout(resolve, 20));
        return storage;
    }

    function insertQueries(pool) {
        return pool.queries.filter(q => /INSERT INTO/i.test(q.text));
    }

    it('inserts into the per-device table when defined', async function () {
        const runtime = { project: { getDevices: () => ({ d1: { id: 'd1', name: 'A', tags: { t1: { id: 't1' } }, daqSettings: { tableName: 'plant_a' } } }) } };
        const settings = makeSettings();
        const storage = await makeStorage(settings, runtime);
        const pool = FakePool.instances[0];

        storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
        await new Promise(resolve => setTimeout(resolve, 20));

        const inserts = insertQueries(pool);
        expect(inserts.length).to.equal(1);
        expect(inserts[0].text).to.match(/INSERT INTO plant_a /);
        // table created on demand
        expect(pool.queries.some(q => /CREATE TABLE IF NOT EXISTS plant_a /.test(q.text))).to.equal(true);
    });

    it('uses the app-level DAQ table when no per-device table is defined', async function () {
        const runtime = { project: { getDevices: () => ({ d1: { id: 'd1', name: 'A', tags: {} } }) } };
        const settings = makeSettings({ tableName: 'app_tbl' });
        const storage = await makeStorage(settings, runtime);
        const pool = FakePool.instances[0];

        storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
        await new Promise(resolve => setTimeout(resolve, 20));

        const inserts = insertQueries(pool);
        expect(inserts.length).to.equal(1);
        expect(inserts[0].text).to.match(/INSERT INTO app_tbl /);
    });

    it("defaults to the 'data' table when no table is defined", async function () {
        const runtime = { project: { getDevices: () => ({ d1: { id: 'd1', name: 'A', tags: {} } }) } };
        const storage = await makeStorage(makeSettings(), runtime);
        const pool = FakePool.instances[0];

        storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
        await new Promise(resolve => setTimeout(resolve, 20));

        const inserts = insertQueries(pool);
        expect(inserts.length).to.equal(1);
        expect(inserts[0].text).to.match(/INSERT INTO data /);
    });

    it('keeps the per-project _p_<name> suffix on a per-device table', async function () {
        const runtime = { project: { getDevices: () => ({ d1: { id: 'd1', name: 'A', tags: {}, daqSettings: { tableName: 'plant_a' } } }) } };
        const settings = makeSettings();
        settings.storage = { project: 'line2' };
        const storage = await makeStorage(settings, runtime);
        const pool = FakePool.instances[0];

        storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
        await new Promise(resolve => setTimeout(resolve, 20));

        const inserts = insertQueries(pool);
        expect(inserts.length).to.equal(1);
        expect(inserts[0].text).to.match(/INSERT INTO plant_a_p_line2 /);
    });

    it('routes each device to its own table', async function () {
        const runtime = { project: { getDevices: () => ({
            d1: { id: 'd1', name: 'A', tags: {}, daqSettings: { tableName: 'plant_a' } },
            d2: { id: 'd2', name: 'B', tags: {}, daqSettings: { tableName: 'plant_b' } },
            d3: { id: 'd3', name: 'C', tags: {} },
        }) } };
        const storage = await makeStorage(makeSettings(), runtime);
        const pool = FakePool.instances[0];

        storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
        storage.addDaqValues({ t2: { id: 't2', value: 1, daq: { enabled: true } } }, 'B', 'd2');
        storage.addDaqValues({ t3: { id: 't3', value: 1, daq: { enabled: true } } }, 'C', 'd3');
        await new Promise(resolve => setTimeout(resolve, 30));

        const tables = insertQueries(pool).map(q => q.text.match(/INSERT INTO (\S+) /)[1]).sort();
        expect(tables).to.deep.equal(['data', 'plant_a', 'plant_b']);
    });
});
