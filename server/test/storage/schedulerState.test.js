'use strict';

/**
 * Schedulers in the project store (spec 021 TASK-009, ADR-009): table schedulerstate per project,
 * one-time copy of scheduler.db, project delete, copy to another project and storage switch.
 * The PostgreSQL cases run only with FUXA_TEST_PG.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const prjstorage = require('../../runtime/project/prjstorage');
const schedulerStorage = require('../../runtime/scheduler/scheduler-storage');
const { SCHEDULER_COPIED_MARKER } = require('../../runtime/project/storage/tables');

const PG_URL = process.env.FUXA_TEST_PG;

function runSql(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, err => err ? reject(err) : resolve());
    });
}

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function writeLegacy(workDir, rows) {
    const file = path.join(workDir, 'scheduler.db');
    const db = new sqlite3.Database(file);
    await runSql(db, `CREATE TABLE schedulers (id TEXT PRIMARY KEY, data TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    for (const row of rows) {
        await runSql(db, 'INSERT INTO schedulers (id, data) VALUES (?, ?)', [row.id, JSON.stringify(row.data)]);
    }
    await new Promise((resolve, reject) => db.close(err => err ? reject(err) : resolve()));
    return file;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 60));

describe('Schedulers in the project store (spec 021 TASK-009)', function () {
    this.timeout(30000);
    let expect, workDir, errors, logger;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    function suite(label, settingsOf, setup) {
        describe(label, () => {
            before(function () {
                if (setup && setup.skip && setup.skip()) {
                    this.skip();
                }
            });

            beforeEach(async () => {
                workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sched-store-'));
                errors = [];
                logger = { info: () => {}, warn: () => {}, error: (m) => errors.push(String(m)) };
                if (setup && setup.beforeEach) {
                    await setup.beforeEach();
                }
            });

            afterEach(async () => {
                schedulerStorage.close();
                try { prjstorage.close(); } catch (_) {}
                await settle();
                if (setup && setup.afterEach) {
                    await setup.afterEach();
                }
                try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
            });

            async function start(project) {
                const settings = settingsOf(workDir, project);
                await prjstorage.init(settings, logger);
                await schedulerStorage.init(settings, logger);
                return settings;
            }

            it('copies scheduler.db once under the open project and leaves the file unchanged (AC 1)', async () => {
                const file = await writeLegacy(workDir, [
                    { id: 's1', data: { name: 'Pumps', devices: [] } },
                    { id: 's2', data: { name: 'Lights', devices: [] } },
                ]);
                const before = sha256(file);
                await start();
                expect(sha256(file)).to.equal(before);
                const all = await schedulerStorage.getAllSchedulers();
                expect(all.map(s => s.id)).to.deep.equal(['s1', 's2']);
                expect(all[0].data).to.deep.equal({ name: 'Pumps', devices: [] });
                expect(await prjstorage.getStoreMeta(SCHEDULER_COPIED_MARKER)).to.be.a('string');

                // a second start copies nothing again: a deleted scheduler stays deleted
                await schedulerStorage.deleteSchedulerData('s1');
                schedulerStorage.close();
                prjstorage.close();
                await settle();
                await start();
                expect((await schedulerStorage.getAllSchedulers()).map(s => s.id)).to.deep.equal(['s2']);
                expect(errors).to.deep.equal([]);
            });

            it('without scheduler.db sets the marker and starts empty', async () => {
                await start();
                expect(await schedulerStorage.getAllSchedulers()).to.deep.equal([]);
                expect(await prjstorage.getStoreMeta(SCHEDULER_COPIED_MARKER)).to.be.a('string');
                // a file that appears later is not copied
                await writeLegacy(workDir, [{ id: 'late', data: { name: 'Late' } }]);
                schedulerStorage.close();
                prjstorage.close();
                await settle();
                await start();
                expect(await schedulerStorage.getAllSchedulers()).to.deep.equal([]);
            });

            it('saves, reads and deletes per project; a project delete removes them (AC 2)', async () => {
                await start();
                await prjstorage.setDefault();
                await prjstorage.switchTo(settingsOf(workDir, 'pb'), { empty: true, title: 'B' });
                const pb = await prjstorage.getProjectId('pb');
                const pa = await prjstorage.getProjectId('');
                expect(pb).to.not.equal(pa);

                await schedulerStorage.setSchedulerData('s1', { name: 'A1' }, pa);
                await schedulerStorage.setSchedulerData('s1', { name: 'B1' }, pb);
                await schedulerStorage.setSchedulerData('s2', { name: 'B2' }, pb);
                // update keeps the row
                await schedulerStorage.setSchedulerData('s2', { name: 'B2b' }, pb);

                expect(await schedulerStorage.getSchedulerData('s1', pa)).to.deep.equal({ name: 'A1' });
                expect(await schedulerStorage.getSchedulerData('s1', pb)).to.deep.equal({ name: 'B1' });
                // without a project id: the open project (pb)
                expect((await schedulerStorage.getAllSchedulers()).map(s => s.data.name)).to.deep.equal(['B1', 'B2b']);
                expect((await schedulerStorage.getAllSchedulers(pa)).map(s => s.id)).to.deep.equal(['s1']);
                expect(await schedulerStorage.getSchedulerData('missing', pa)).to.equal(null);

                await schedulerStorage.deleteSchedulerData('s1', pb);
                expect((await schedulerStorage.getAllSchedulers(pb)).map(s => s.id)).to.deep.equal(['s2']);
                expect((await schedulerStorage.getAllSchedulers(pa)).map(s => s.id)).to.deep.equal(['s1']);

                // back to the default project, delete pb: its schedulers go with it
                await prjstorage.switchTo(settingsOf(workDir), { use: true });
                await prjstorage.deleteProject('pb');
                expect(await prjstorage.getSchedulers(pb)).to.deep.equal([]);
                expect((await schedulerStorage.getAllSchedulers()).map(s => s.id)).to.deep.equal(['s1']);
            });

            it('a copy to a new project carries the schedulers without the run guard', async () => {
                await start();
                await prjstorage.setDefault();
                await schedulerStorage.setSchedulerData('s1', { name: 'A1' });
                await prjstorage.switchTo(settingsOf(workDir, 'pc'));
                const copied = await prjstorage.getSchedulers();
                expect(copied.map(s => s.id)).to.deep.equal(['s1']);
                expect(copied[0]).to.deep.include({ data: { name: 'A1' }, lastRun: {} });
            });
        });
    }

    const sqliteSettings = (dir, project) => ({ workDir: dir, storage: Object.assign({ type: 'sqlite' }, project ? { project: project } : {}) });
    suite('SQLite store', sqliteSettings);

    let pgSuffix;
    function pgBlock() {
        const url = new URL(PG_URL);
        return {
            host: url.hostname, port: Number(url.port) || 5432, database: url.pathname.slice(1),
            user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
            schema: 'fuxa_sched_' + pgSuffix, maxPoolSize: 4,
        };
    }
    async function pgQuery(sql, params) {
        const { Pool } = require('pg');
        const pool = new Pool({ connectionString: PG_URL });
        try {
            return (await pool.query(sql, params)).rows;
        } finally {
            await pool.end();
        }
    }
    async function dropPgSchemas() {
        const schemas = await pgQuery("SELECT nspname FROM pg_namespace WHERE nspname LIKE '%' || $1 OR nspname LIKE 'prjstorage_backup_%'", [pgSuffix]);
        for (const row of schemas) {
            await pgQuery(`DROP SCHEMA IF EXISTS ${row.nspname} CASCADE`);
        }
    }
    const pgSettings = (dir, project) => ({ workDir: dir, storage: Object.assign({ type: 'postgres', postgres: pgBlock() }, project ? { project: project } : {}) });
    const pgSetup = {
        skip: () => !PG_URL,
        beforeEach: async () => { pgSuffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 7); },
        afterEach: dropPgSchemas,
    };
    suite('PostgreSQL store', pgSettings, pgSetup);

    describe('storage switch SQLite → PostgreSQL', () => {
        before(function () {
            if (!PG_URL) {
                this.skip();
            }
        });

        beforeEach(() => {
            workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sched-switch-'));
            errors = [];
            logger = { info: () => {}, warn: () => {}, error: (m) => errors.push(String(m)) };
            pgSuffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        });

        afterEach(async () => {
            schedulerStorage.close();
            try { prjstorage.close(); } catch (_) {}
            await settle();
            await dropPgSchemas();
            try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
        });

        it('carries the schedulers and the copy marker', async () => {
            const settings = sqliteSettings(workDir);
            await prjstorage.init(settings, logger);
            await schedulerStorage.init(settings, logger);
            await prjstorage.setDefault();
            await schedulerStorage.setSchedulerData('s1', { name: 'Moved' });
            await prjstorage.switchTo(pgSettings(workDir));
            expect((await schedulerStorage.getAllSchedulers()).map(s => s.data)).to.deep.equal([{ name: 'Moved' }]);
            expect(await prjstorage.getStoreMeta(SCHEDULER_COPIED_MARKER)).to.be.a('string');
        });
    });
});
