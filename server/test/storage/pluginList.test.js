'use strict';

/**
 * Plugin list of the project store (spec 018): store-wide tables plugins / storemeta, seed once,
 * kept out of the project tables, merged on a copy to another store (ADR-004).
 * SQLite always; PostgreSQL with FUXA_TEST_PG.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pool } = require('pg');

const PG_URL = process.env.FUXA_TEST_PG;

const opcua = { name: 'node-opcua', version: '2.149.0', group: 'connection-device', type: 'OPCUA', module: './opcua', custom: false };
const modbus = { name: 'modbus-serial', version: '8.0.19', group: 'connection-device', type: 'Modbus', module: './modbus', custom: false };
const custom = { name: '@acme/helper', version: '1.2.3', group: 'service', type: '@acme/helper', module: '', custom: true };
const names = (list) => list.entries.map(entry => entry.name);

describe('Plugin list of the project store (spec 018)', function () {
    this.timeout(30000);
    let expect, storage, workDir, schema, logger;

    const sqliteSettings = (file) => ({ workDir: workDir, storage: { type: 'sqlite', sqlite: file ? { file: file } : undefined } });
    function pgSettings() {
        const url = new URL(PG_URL);
        return { workDir: workDir, storage: { type: 'postgres', postgres: {
            host: url.hostname, port: Number(url.port) || 5432, database: url.pathname.slice(1),
            user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema: schema, maxPoolSize: 4 } } };
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        delete require.cache[require.resolve('../../runtime/project/prjstorage')];
        storage = require('../../runtime/project/prjstorage');
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-plugins-'));
        schema = 'fuxa_plg_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        logger = { info: () => {}, warn: () => {}, error: () => {} };
    });

    afterEach(async () => {
        try { storage.close(); } catch (_) {}
        await settle();
        if (PG_URL) {
            const pool = new Pool({ connectionString: PG_URL });
            try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } catch (_) {}
            await pool.end();
        }
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    });

    // the backend prjstorage uses (other tests may reload the backend modules)
    const backendOf = (settings) => require('../../runtime/project/storage').getStorage(settings);

    function listBehaviour(settingsFn) {
        return async function () {
            if (!settingsFn) {
                this.skip();
            }
            await storage.init(settingsFn(), logger);
            expect(await storage.getPluginList()).to.deep.equal({ recorded: false, entries: [] });

            expect(await storage.seedPluginList([opcua, custom])).to.equal(true);
            let list = await storage.getPluginList();
            expect(list.recorded).to.equal(true);
            expect(names(list)).to.deep.equal(['@acme/helper', 'node-opcua']);
            const helper = list.entries.find(entry => entry.name === '@acme/helper');
            expect(helper).to.include({ version: '1.2.3', group: 'service', custom: true });
            expect(helper.updated).to.match(/^\d{4}-/);

            // a second seed writes nothing
            expect(await storage.seedPluginList([modbus])).to.equal(false);
            expect(names(await storage.getPluginList())).to.deep.equal(['@acme/helper', 'node-opcua']);

            await storage.setPluginEntry(Object.assign({}, opcua, { version: '2.150.0' }));
            await storage.setPluginEntry(modbus);
            list = await storage.getPluginList();
            expect(list.entries.find(entry => entry.name === 'node-opcua').version).to.equal('2.150.0');
            expect(names(list)).to.deep.equal(['@acme/helper', 'modbus-serial', 'node-opcua']);
            await storage.removePluginEntry('modbus-serial');
            await storage.removePluginEntry('not-there');
            expect(names(await storage.getPluginList())).to.deep.equal(['@acme/helper', 'node-opcua']);

            // project save, export, clear and import never touch the store-wide list
            const backend = backendOf(settingsFn());
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'v1', value: { id: 'v1' } });
            const exported = await backend.exportTables();
            await backend.importTables(exported, { backup: true });
            await storage.clearProject();
            await storage.setDefault();
            const project = await backend.exportProject();
            await backend.importProject(project);
            list = await storage.getPluginList();
            expect(list.recorded).to.equal(true);
            expect(names(list)).to.deep.equal(['@acme/helper', 'node-opcua']);
            expect(JSON.stringify(exported)).to.not.contain('node-opcua');
        };
    }

    it('SQLite: lists, seeds once, upserts and removes, untouched by the project tables', listBehaviour(() => sqliteSettings()));
    it('PostgreSQL: the same', listBehaviour(PG_URL ? pgSettings : null));

    it('PostgreSQL: two servers seeding together write the list once', async function () {
        if (!PG_URL) {
            this.skip();
        }
        await storage.init(pgSettings(), logger);
        const pg = backendOf(pgSettings());
        const results = await Promise.all([pg.seedPluginList([opcua]), pg.seedPluginList([modbus]), pg.seedPluginList([custom])]);
        expect(results.filter(Boolean)).to.have.length(1);
        expect((await storage.getPluginList()).entries).to.have.length(1);
    });

    it('spec 019 PostgreSQL: a record or removal notifies the other servers, whose listener reports plugins', async function () {
        if (!PG_URL) {
            this.skip();
        }
        const { Client } = require('pg');
        await storage.init(pgSettings(), logger);
        const other = new Client({ connectionString: PG_URL });
        await other.connect();
        const notices = [];
        other.on('notification', (message) => notices.push(JSON.parse(message.payload)));
        await other.query('LISTEN fuxa_project');
        try {
            await storage.setPluginEntry(opcua);
            await storage.removePluginEntry(opcua.name);
            await settle();
            const ours = notices.filter(notice => notice.schema === schema);
            expect(ours).to.have.length(2);
            ours.forEach(notice => {
                expect(notice).to.include({ plugins: true });
                expect(notice.tables).to.deep.equal([]);        // older servers ignore it
            });

            // a notice of another server reaches the change callback as { plugins: true }, nothing else
            const changes = [];
            storage.onExternalChange((change) => changes.push(change));
            await new Promise(resolve => setTimeout(resolve, 500));     // LISTEN runs
            await other.query('SELECT pg_notify($1, $2)', ['fuxa_project',
                JSON.stringify({ origin: 'another-server', schema: schema, tables: [], plugins: true })]);
            await new Promise(resolve => setTimeout(resolve, 300));
            expect(changes).to.deep.equal([{ plugins: true, tables: [], reconnected: false }]);
        } finally {
            storage.onExternalChange(null);
            await other.end();
        }
    });

    describe('copy to another store (ADR-004)', () => {
        async function prepareSource() {
            await storage.init(sqliteSettings('a.fuxap.db'), logger);
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'v1', value: { id: 'v1' } });
            await storage.seedPluginList([opcua, modbus]);
        }

        async function prepareTarget() {
            await storage.init(sqliteSettings('b.fuxap.db'), logger);
            await storage.seedPluginList([Object.assign({}, opcua, { version: '2.100.0' }), custom]);
            storage.close();
            await settle();
        }

        it('a switch with copy adds the source plugins the target lacks, the target keeps its versions', async () => {
            await prepareTarget();
            await prepareSource();
            await storage.switchTo(sqliteSettings('b.fuxap.db'));
            const list = await storage.getPluginList();
            expect(names(list)).to.deep.equal(['@acme/helper', 'modbus-serial', 'node-opcua']);
            expect(list.entries.find(entry => entry.name === 'node-opcua').version).to.equal('2.100.0');
            expect(list.recorded).to.equal(true);
        });

        it('a copy to a store never recorded adds the source list but not the marker', async () => {
            await prepareSource();
            await storage.switchTo(sqliteSettings('c.fuxap.db'));
            const list = await storage.getPluginList();
            expect(names(list)).to.deep.equal(['modbus-serial', 'node-opcua']);
            expect(list.recorded).to.equal(false);
        });

        it('opening the project of the other store copies nothing, and the source list is unchanged', async () => {
            await prepareTarget();
            await storage.init(sqliteSettings('b.fuxap.db'), logger);
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'v2', value: { id: 'v2' } });
            storage.close();
            await settle();
            await prepareSource();
            await storage.switchTo(sqliteSettings('b.fuxap.db'), { use: true });
            expect(names(await storage.getPluginList())).to.deep.equal(['@acme/helper', 'node-opcua']);
            await storage.switchTo(sqliteSettings('a.fuxap.db'), { use: true });
            expect(names(await storage.getPluginList())).to.deep.equal(['modbus-serial', 'node-opcua']);
        });

        it('another project of the same store shares the list', async () => {
            await prepareSource();
            const other = sqliteSettings('a.fuxap.db');
            other.storage.project = 'second';
            await storage.switchTo(other, { empty: true, title: 'Second' });
            expect(names(await storage.getPluginList())).to.deep.equal(['modbus-serial', 'node-opcua']);
        });

        it('PostgreSQL: the copy at start (storage type changed) merges the list', async function () {
            if (!PG_URL) {
                this.skip();
            }
            await storage.init(sqliteSettings(), logger);
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'v1', value: { id: 'v1' } });
            await storage.seedPluginList([opcua]);
            storage.close();
            await settle();
            const settings = pgSettings();
            settings.storage.postgres = Object.assign({}, settings.storage.postgres);
            await storage.init(settings, logger);
            expect(names(await storage.getPluginList())).to.deep.equal(['node-opcua']);
        });
    });
});
