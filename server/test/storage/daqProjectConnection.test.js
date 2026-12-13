'use strict';

/**
 * docs/specs/005-daq-project-connection: the DAQ PostgreSQL on the project storage connection
 */

const daqConnection = require('../../runtime/storage/daq-connection');

describe('DAQ PostgreSQL on the project connection (spec 005)', function () {
    let expect;
    let loadedWithFakePg = [];
    let originalPgCache;
    let PostgreSQL;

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
            this.queries.push({ text: (text && text.text) || text, params });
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

    beforeEach(function () {
        FakePool.instances = [];
        const pgPath = require.resolve('pg');
        originalPgCache = require.cache[pgPath];
        require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: FakePool } };
        const modulePath = require.resolve('../../runtime/storage/postgresql/index.js');
        delete require.cache[modulePath];
        const before = new Set(Object.keys(require.cache));
        PostgreSQL = require('../../runtime/storage/postgresql/index.js');
        // the modules loaded with the fake pg: dropped after the test, so the later tests get the real pg
        loadedWithFakePg = Object.keys(require.cache).filter(key => !before.has(key));
    });

    afterEach(function () {
        loadedWithFakePg.forEach(key => delete require.cache[key]);
        loadedWithFakePg = [];
        const pgPath = require.resolve('pg');
        if (originalPgCache) {
            require.cache[pgPath] = originalPgCache;
        } else {
            delete require.cache[pgPath];
        }
    });

    const PROJECT = { host: 'pg-project', port: 5433, database: 'plant', user: 'fuxa', password: 'secret', schema: 'site1' };

    function settingsWith(daqstore, storageType = 'postgres') {
        return {
            storage: { type: storageType, postgres: Object.assign({}, PROJECT) },
            daqstore: Object.assign({ type: 'postgresql' }, daqstore)
        };
    }

    function logger() {
        const log = { errors: [], info() {}, warn() {}, debug() {} };
        log.error = (message) => log.errors.push(String(message));
        return log;
    }

    async function start(settings, runtime, log = logger()) {
        const storage = PostgreSQL.create(settings, log, null, runtime || { project: { getDevices: () => ({}) } });
        await new Promise(resolve => setTimeout(resolve, 20));
        return { storage, pool: FakePool.instances[0], log };
    }

    describe('resolver', function () {
        it('uses the project storage connection when the option is on', function () {
            const settings = settingsWith({ useProjectConnection: true, url: 'postgres://other:5432', database: 'other' });
            expect(daqConnection.status(settings)).to.equal('used');
            expect(daqConnection.effectiveType(settings)).to.equal('postgresql');
            expect(daqConnection.connection(settings)).to.deep.equal({
                host: 'pg-project', port: 5433, database: 'plant', user: 'fuxa', password: 'secret', ssl: false, schema: 'site1'
            });
        });

        it('falls back to SQLite when the project storage is not PostgreSQL', function () {
            const settings = settingsWith({ useProjectConnection: true }, 'sqlite');
            expect(daqConnection.status(settings)).to.equal('fallback-sqlite');
            expect(daqConnection.effectiveType(settings)).to.equal('SQlite');
        });

        it('keeps the own connection when the option is off', function () {
            const settings = settingsWith({ url: 'postgres://daq-host:6000', database: 'daq', schema: 'hist', credentials: { username: 'd', password: 'p' } });
            expect(daqConnection.status(settings)).to.equal('off');
            expect(daqConnection.connection(settings)).to.deep.equal({
                host: 'daq-host', port: 6000, database: 'daq', user: 'd', password: 'p', ssl: false, schema: 'hist'
            });
            expect(daqConnection.effectiveType({ daqstore: { type: 'QuestDB' } })).to.equal('questDB');
            expect(daqConnection.effectiveType({})).to.equal('SQlite');
        });

        it('knows the project tables', function () {
            ['views', 'Devices', 'devicesSecurity', 'users', 'roles', 'projects', 'fuxa_ha_lease'].forEach(name => {
                expect(daqConnection.isProjectTable(name), name).to.equal(true);
            });
            ['data', 'history', 'views_p_line2'].forEach(name => {
                expect(daqConnection.isProjectTable(name), name).to.equal(false);
            });
        });
    });

    describe('backend', function () {
        it('records in the project schema with the project login', async function () {
            const { storage, pool } = await start(settingsWith({ useProjectConnection: true, tableName: 'data' }));
            expect(pool.config).to.include({ host: 'pg-project', port: 5433, database: 'plant', user: 'fuxa', password: 'secret' });
            expect(pool.queries.some(q => /CREATE SCHEMA IF NOT EXISTS "site1"/.test(q.text))).to.equal(true);
            storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(pool.queries.some(q => /INSERT INTO "site1"\.data /.test(q.text))).to.equal(true);
        });

        it('starts without DAQ credentials when the project connection is used', async function () {
            const { pool, log } = await start(settingsWith({ useProjectConnection: true }));
            expect(pool).to.not.equal(undefined);
            expect(log.errors.filter(e => /credentials missing/.test(e))).to.have.length(0);
        });

        it('writes nothing to a project table', async function () {
            const runtime = { project: { getDevices: () => ({ d1: { id: 'd1', name: 'A', tags: { t1: { id: 't1' } }, daqSettings: { tableName: 'views' } } }) } };
            const { storage, pool, log } = await start(settingsWith({ useProjectConnection: true }), runtime);
            storage.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'A', 'd1');
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(pool.queries.filter(q => /INSERT INTO|CREATE TABLE IF NOT EXISTS "site1"\.views/.test(q.text))).to.have.length(0);
            expect(log.errors.some(e => /is a project table/.test(e))).to.equal(true);
            await storage.getDaqValue('t1', 0, 1).then(() => { throw new Error('read'); }, err => {
                expect(err.message).to.match(/is a project table/);
            });
        });

        it('a backend created after a project storage switch records in the new schema (AC-4)', async function () {
            const settings = settingsWith({ useProjectConnection: true });
            await start(settings);
            settings.storage.postgres = Object.assign({}, PROJECT, { schema: 'site2', database: 'plant2' });
            const second = PostgreSQL.create(settings, logger(), null, { project: { getDevices: () => ({}) } });
            await new Promise(resolve => setTimeout(resolve, 20));
            const pool = FakePool.instances[1];
            expect(pool.config).to.include({ database: 'plant2' });
            second.addDaqValues({ t1: { id: 't1', value: 2, daq: { enabled: true } } }, 'A', 'd1');
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(pool.queries.some(q => /INSERT INTO "site2"\.data /.test(q.text))).to.equal(true);
        });

        it('keeps the own connection when the option is off', async function () {
            const { pool } = await start(settingsWith({ url: 'postgres://daq-host:6000', database: 'daq', credentials: { username: 'd', password: 'p' } }));
            expect(pool.config).to.include({ host: 'daq-host', port: 6000, database: 'daq', user: 'd', password: 'p' });
        });
    });
});
