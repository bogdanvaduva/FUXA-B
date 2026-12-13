'use strict';

/**
 * Several projects in one FUXA (settings.storage.project): one store containing ALL projects,
 * one in use at a time. SQLite: project.fuxap.db; PostgreSQL: one schema with a projects table
 * and project_id on every scoped table. prjstorage.switchTo between projects of the same store,
 * prjstorage.listProjects, /api/projects
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');

const PG_URL = process.env.FUXA_TEST_PG;

describe('Multi-project storage', function () {
    this.timeout(30000);
    let expect, storage, workDir, logs, logger;

    const sqliteSettings = (project) => ({ workDir: workDir, storage: Object.assign({ type: 'sqlite' }, project ? { project: project } : {}) });
    const marker = () => JSON.parse(fs.readFileSync(path.join(workDir, 'prjstorage.json'), 'utf8'));
    const viewNames = async () => (await storage.getSection(storage.TableType.VIEWS)).map(r => r.name);
    const general = async (name) => (await storage.getSection(storage.TableType.GENERAL, name)).map(r => JSON.parse(r.value))[0];
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));

    before(async function () {
        expect = (await import('chai')).expect;
    });

    beforeEach(async () => {
        delete require.cache[require.resolve('../../runtime/project/prjstorage')];
        storage = require('../../runtime/project/prjstorage');
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-prj-multi-'));
        logs = [];
        logger = { info: m => logs.push(['info', m]), warn: m => logs.push(['warn', m]), error: m => logs.push(['error', m]) };
    });

    afterEach(async () => {
        try { storage.close(); } catch (_) {}
        await settle();
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    });

    async function defaultProject() {
        await storage.init(sqliteSettings(), logger);
        await storage.setDefault();
        await storage.setSections([
            { table: storage.TableType.VIEWS, name: 'v1', value: { id: 'v1' } },
            { table: storage.TableType.VIEWS, name: 'v2', value: { id: 'v2' } },
            { table: storage.TableType.DEVICESSECURITY, name: 'd1', value: { user: 'plc' } },
        ]);
    }

    describe('project name', () => {
        const projectName = require('../../runtime/project/storage/project-name');

        it('keeps all the projects in one SQLite file', () => {
            expect(projectName.SQLITE_STORE_FILE).to.equal('project.fuxap.db');
        });

        it('reads the project of the settings, default and invalid names', () => {
            expect(projectName.getProjectName({ storage: {} })).to.equal('');
            expect(projectName.getProjectName({ storage: { project: 'default' } })).to.equal('');
            expect(projectName.getProjectName({ storage: { project: 'a1' } })).to.equal('a1');
            expect(() => projectName.getProjectName({ storage: { project: '../x' } })).to.throw(/not valid/);
            expect(projectName.isValidProjectName('a-b')).to.equal(false);
            expect(projectName.isValidProjectName('x'.repeat(41))).to.equal(false);
        });
    });

    describe('SQLite projects (switchTo, listProjects)', () => {
        it('lists only the default project at first', async () => {
            await defaultProject();
            const projects = await storage.listProjects();
            expect(projects.map(p => [p.name, p.active])).to.deep.equal([['', true]]);
            expect(storage.getCurrent().project).to.equal('');
            expect(marker().project).to.equal('default');
        });

        it('creates an empty project with a title in its own file and opens it', async () => {
            await defaultProject();
            const result = await storage.switchTo(sqliteSettings('line2'), { empty: true, title: 'Line 2' });
            expect(result.rows).to.equal(0);
            expect(fs.existsSync(path.join(workDir, 'project.fuxap.db'))).to.equal(true);
            expect(await viewNames()).to.deep.equal([]);
            expect(await general('name')).to.equal('Line 2');
            expect(await general('version')).to.equal('1.00');
            expect((await storage.getSection(storage.TableType.DEVICESSECURITY)).length).to.equal(0);
            expect(storage.getCurrent()).to.include({ type: 'sqlite', project: 'line2' });
            expect(marker()).to.include({ project: 'line2' });
            expect(path.basename(marker().file)).to.equal('project.fuxap.db');
            const projects = await storage.listProjects();
            expect(projects.map(p => [p.name, p.active])).to.deep.equal([['', false], ['line2', true]]);
        });

        it('copies the current project to a new project, then opens the previous one with use', async () => {
            await defaultProject();
            await storage.setAlarmRows([{
                nametype: 'temp^~^high', type: 'high', status: 'NA', text: 'Hot', grp: 'g',
                ontime: 1710000000000, offtime: 0, acktime: 0, userack: '', value: '42', toremove: false
            }]);
            const result = await storage.switchTo(sqliteSettings('copy1'));
            expect(result.rows).to.equal(5);
            expect(result.backup).to.equal(null);
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
            // spec 007 Q1: the copy carries the alarm state but starts with an empty history
            expect((await storage.getAlarmState()).map(r => r.nametype)).to.deep.equal(['temp^~^high']);
            expect(await storage.getAlarmHistory(0, Number.MAX_SAFE_INTEGER)).to.deep.equal([]);
            expect((await storage.getSection(storage.TableType.DEVICESSECURITY)).length).to.equal(1);
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'only-copy', value: 1 });

            const back = await storage.switchTo(sqliteSettings(), { use: true });
            expect(back.used).to.equal(true);
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
            // the source project keeps its history
            expect((await storage.getAlarmHistory(0, Number.MAX_SAFE_INTEGER)).map(r => r.text)).to.deep.equal(['Hot']);
            expect(storage.getCurrent().project).to.equal('');
            expect(marker().project).to.equal('default');

            await storage.switchTo(sqliteSettings('copy1'), { use: true });
            expect(await viewNames()).to.deep.equal(['v1', 'v2', 'only-copy']);
        });

        it('opens an existing project with use', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('p1'), { empty: true });
            await storage.switchTo(sqliteSettings(), { use: true });
            await storage.switchTo(sqliteSettings('p1'), { use: true });
            expect((await storage.listProjects()).map(p => p.name)).to.deep.equal(['', 'p1']);
        });

        it('refuses to open the project in use', async () => {
            await defaultProject();
            let error;
            await storage.switchTo(sqliteSettings('default')).catch(err => { error = err; });
            expect(error.message).to.contain('the project is already active');
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
        });

        it('refuses to use an empty project and keeps the current one open', async () => {
            await defaultProject();
            const markerBefore = marker();
            let error;
            await storage.switchTo(sqliteSettings('missing'), { use: true }).catch(err => { error = err; });
            expect(error.message).to.contain('there is no project in SQLite');
            expect(storage.getCurrent().project).to.equal('');
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
            expect(marker()).to.deep.equal(markerBefore);
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'still-writable', value: 1 });
            expect(await viewNames()).to.deep.equal(['v1', 'v2', 'still-writable']);
        });

        it('refuses to create a project over an existing one and keeps the current one open', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('p1'));
            await storage.switchTo(sqliteSettings(), { use: true });
            let error;
            await storage.switchTo(sqliteSettings('p1'), { empty: true }).catch(err => { error = err; });
            expect(error.message).to.contain('there is already a project');
            expect(storage.getCurrent().project).to.equal('');
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
        });

        it('opens the project of settings.storage.project at start', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('p2'), { empty: true });
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'p2-view', value: 1 });
            storage.close();
            await settle();
            expect(await storage.init(sqliteSettings('p2'), logger)).to.equal(true);
            expect(await viewNames()).to.deep.equal(['p2-view']);
            expect(logs.some(([l]) => l === 'warn')).to.equal(false);
        });

        it('renames a project and keeps its data', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('old'), { empty: true });
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'keep', value: 1 });
            await storage.switchTo(sqliteSettings(), { use: true });
            await storage.renameProject('old', 'new', 'New Title');
            expect((await storage.listProjects()).map(p => [p.name, p.title])).to.deep.equal([['', 'default'], ['new', 'New Title']]);
            await storage.switchTo(sqliteSettings('new'), { use: true });
            expect(await viewNames()).to.deep.equal(['keep']);
        });

        it('renames the active project and updates the marker', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('a1'), { empty: true });
            await storage.renameProject('a1', 'a2', 'A2');
            expect(storage.getCurrent().project).to.equal('a2');
            expect(marker().project).to.equal('a2');
            storage.close();
            await settle();
            expect(await storage.init(sqliteSettings('a2'), logger)).to.equal(true);
            expect(storage.getCurrent().project).to.equal('a2');
        });

        it('refuses to rename the default project or to an existing name', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('x'), { empty: true });
            await storage.switchTo(sqliteSettings(), { use: true });
            let error;
            await storage.renameProject('default', 'y').catch(err => { error = err; });
            expect(error.message).to.contain('default project cannot be renamed');
            error = null;
            await storage.renameProject('x', 'default').catch(err => { error = err; });
            expect(error.message).to.contain('not valid');
            error = null;
            await storage.renameProject('x', 'x').catch(err => { error = err; });
            expect(error).to.equal(null);
        });

        it('deletes a project with a backup and refuses the default/active one', async () => {
            await defaultProject();
            await storage.switchTo(sqliteSettings('gone'), { empty: true });
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'gone-view', value: 1 });
            await storage.switchTo(sqliteSettings(), { use: true });
            const result = await storage.deleteProject('gone', { backup: true });
            expect(result.rows).to.be.greaterThan(0);
            expect(result.backup).to.not.equal(null);
            expect(fs.existsSync(result.backup)).to.equal(true);
            expect((await storage.listProjects()).map(p => p.name)).to.deep.equal(['']);
            let error;
            await storage.deleteProject('default').catch(err => { error = err; });
            expect(error.message).to.contain('default project cannot be deleted');
            error = null;
            await storage.deleteProject('', { backup: true }).catch(err => { error = err; });
            expect(error).to.not.equal(null);
        });
    });

    describe('API /api/projects', () => {
        let server, runtime, restarted;

        async function call(method, route, body) {
            return new Promise((resolve, reject) => {
                const req = http.request({ host: '127.0.0.1', port: server.address().port, method: method, path: route, headers: { 'Content-Type': 'application/json' } }, res => {
                    let data = '';
                    res.on('data', c => { data += c; });
                    res.on('end', () => resolve({ status: res.statusCode, json: data ? JSON.parse(data) : null, body: data }));
                });
                req.on('error', reject);
                req.end(body ? JSON.stringify(body) : undefined);
            });
        }

        async function start(permission) {
            await defaultProject();
            restarted = 0;
            const settings = Object.assign(sqliteSettings(), { userSettingsFile: path.join(workDir, 'mysettings.json') });
            fs.writeFileSync(settings.userSettingsFile, JSON.stringify({ language: 'en' }));
            runtime = { settings: settings, logger: logger, project: {}, restart: async () => { restarted++; } };
            delete require.cache[require.resolve('../../api/project-storage')];
            delete require.cache[require.resolve('../../api/project-list')];
            const storageApi = require('../../api/project-storage');
            const listApi = require('../../api/project-list');
            storageApi.init(runtime, (req, res, next) => next(), () => permission);
            listApi.init(runtime, (req, res, next) => next(), () => permission);
            const app = express();
            app.use(express.json());
            app.use(storageApi.app());
            app.use(listApi.app());
            server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        }

        afterEach(async () => {
            if (server) {
                await new Promise(resolve => server.close(resolve));
                server = null;
            }
        });

        const savedStorage = () => JSON.parse(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8')).storage;

        it('lists, creates, opens the projects and saves the project in mysettings.json', async () => {
            await start(-1);
            let res = await call('GET', '/api/projects');
            expect(res.status, res.body).to.equal(200);
            expect(res.json).to.deep.include({ active: 'default', type: 'sqlite' });
            expect(res.json.projects.map(p => p.name)).to.deep.equal(['default']);

            res = await call('POST', '/api/projects', { name: 'line2', title: 'Line 2', mode: 'empty' });
            expect(res.status, res.body).to.equal(200);
            expect(restarted).to.equal(1);
            expect(runtime.settings.storage.project).to.equal('line2');
            expect(savedStorage()).to.deep.include({ type: 'sqlite', project: 'line2' });
            expect(await general('name')).to.equal('Line 2');

            res = await call('POST', '/api/projects', { name: 'line2' });
            expect(res.status).to.equal(409);

            res = await call('GET', '/api/projects');
            expect(res.json.active).to.equal('line2');
            expect(res.json.projects.map(p => [p.name, p.active])).to.deep.equal([['default', false], ['line2', true]]);

            res = await call('POST', '/api/projects/default/open');
            expect(res.status, res.body).to.equal(200);
            expect(restarted).to.equal(2);
            expect(runtime.settings.storage).to.not.have.property('project');
            expect(savedStorage()).to.not.have.property('project');
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);

            res = await call('POST', '/api/projects/default/open');
            expect(res.json).to.include({ ok: true, unchanged: true });
            expect(restarted).to.equal(2);
        });

        it('creates a project as a copy of the current one', async () => {
            await start(-1);
            const res = await call('POST', '/api/projects', { name: 'copy1', mode: 'copy' });
            expect(res.status, res.body).to.equal(200);
            expect(res.json.rows).to.equal(5);
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
        });

        it('renames and deletes projects through the API', async () => {
            await start(-1);
            let res = await call('POST', '/api/projects', { name: 'p', title: 'P', mode: 'empty' });
            expect(res.status, res.body).to.equal(200);
            res = await call('POST', '/api/projects/default/open');
            expect(res.status).to.equal(200);
            res = await call('PUT', '/api/projects/p', { name: 'q', title: 'Q' });
            expect(res.status, res.body).to.equal(200);
            expect(res.json.name).to.equal('q');
            res = await call('GET', '/api/projects');
            expect(res.json.projects.map(p => p.name)).to.deep.equal(['default', 'q']);
            res = await call('DELETE', '/api/projects/q');
            expect(res.status, res.body).to.equal(200);
            expect(res.json.rows).to.be.greaterThan(0);
            res = await call('GET', '/api/projects');
            expect(res.json.projects.map(p => p.name)).to.deep.equal(['default']);
            res = await call('DELETE', '/api/projects/default');
            expect(res.status).to.equal(400);
        });

        it('sets a project permission (admin only) and filters the list', async () => {
            await start(-1);
            let res = await call('POST', '/api/projects', { name: 'locked', mode: 'empty' });
            expect(res.status, res.body).to.equal(200);
            res = await call('POST', '/api/projects/default/open');
            expect(res.status).to.equal(200);
            res = await call('PUT', '/api/projects/locked/permission', { permission: { groups: 2 } });
            expect(res.status, res.body).to.equal(200);
            expect(res.json.permission).to.deep.equal({ groups: 2 });
            res = await call('GET', '/api/projects');
            expect(res.json.projects.map(p => p.name)).to.deep.equal(['default', 'locked']);
            res = await call('PUT', '/api/projects/locked/permission', { permission: null });
            expect(res.status).to.equal(200);
        });

        it('keeps the project of the storage switch block (storage type change)', async () => {
            await start(-1);
            await call('POST', '/api/projects', { name: 'line2' });
            const res = await call('GET', '/api/project-storage');
            expect(res.json.settings.project).to.equal('line2');
        });

        it('rejects invalid names, modes and unknown projects', async () => {
            await start(-1);
            expect((await call('POST', '/api/projects', { name: '../x' })).status).to.equal(400);
            expect((await call('POST', '/api/projects', { name: 'default' })).status).to.equal(400);
            expect((await call('POST', '/api/projects', { name: 'ok', mode: 'other' })).status).to.equal(400);
            expect((await call('POST', '/api/projects/nothere/open')).status).to.equal(404);
            expect(restarted).to.equal(0);
            expect(fs.readdirSync(workDir).filter(f => f.endsWith('.db'))).to.deep.equal(['project.fuxap.db']);
        });

        it('refuses non-admin users for mutations but lets them list', async () => {
            await start(0);
            expect((await call('GET', '/api/projects')).status).to.equal(200);
            expect((await call('POST', '/api/projects', { name: 'x' })).status).to.equal(401);
            expect((await call('POST', '/api/projects/default/open')).status).to.equal(401);
        });
    });

    describe('PostgreSQL projects', () => {
        let pgSuffix, Pool;

        function pgBlock() {
            const url = new URL(PG_URL);
            return {
                host: url.hostname, port: Number(url.port) || 5432, database: url.pathname.slice(1),
                user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema: 'fuxa_multi_default_' + pgSuffix, maxPoolSize: 4,
            };
        }
        const pgSettings = (project) => ({ workDir: workDir, storage: Object.assign({ type: 'postgres', postgres: pgBlock() }, project ? { project: project } : {}) });

        async function pgQuery(sql, params) {
            const pool = new Pool({ connectionString: PG_URL });
            try {
                return (await pool.query(sql, params)).rows;
            } finally {
                await pool.end();
            }
        }

        before(function () {
            if (!PG_URL) {
                this.skip();
            }
            Pool = require('pg').Pool;
        });

        beforeEach(() => {
            pgSuffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        });

        afterEach(async () => {
            try { storage.close(); } catch (_) {}
            await settle();
            const schemas = await pgQuery("SELECT nspname FROM pg_namespace WHERE nspname LIKE '%' || $1 OR nspname LIKE 'prjstorage_backup_%'", [pgSuffix]);
            for (const row of schemas) {
                await pgQuery(`DROP SCHEMA IF EXISTS ${row.nspname} CASCADE`);
            }
        });

        it('creates projects in the single store schema, lists and opens them', async () => {
            await storage.init(pgSettings(), logger);
            await storage.setDefault();
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'pg-default', value: 1 });
            const name = 'a_' + pgSuffix;
            await storage.switchTo(pgSettings(name), { empty: true, title: 'A' });
            // single store: every project is a row of the configured schema, no schema of its own
            expect(storage.getCurrent()).to.include({ type: 'postgres', schema: pgBlock().schema, project: name });
            expect(await general('name')).to.equal('A');
            await storage.setSection({ table: storage.TableType.VIEWS, name: 'pg-a', value: 1 });
            const listed = (await storage.listProjects()).map(p => p.name);
            expect(listed[0]).to.equal('');
            expect(listed).to.include(name);
            expect(listed).to.not.include('multi_default_' + pgSuffix);

            await storage.switchTo(pgSettings(), { use: true });
            expect(await viewNames()).to.deep.equal(['pg-default']);
            await storage.switchTo(pgSettings(name), { use: true });
            expect(await viewNames()).to.deep.equal(['pg-a']);
        });

        it('keeps the project on a storage type switch (SQLite <-> PostgreSQL)', async () => {
            const name = 'b_' + pgSuffix;
            await defaultProject();
            await storage.switchTo(sqliteSettings(name));
            await storage.switchTo(pgSettings(name));
            expect(storage.getCurrent()).to.include({ type: 'postgres', schema: pgBlock().schema, project: name });
            expect(await viewNames()).to.deep.equal(['v1', 'v2']);
        });

        it('lists the PostgreSQL projects while SQLite is in use (own connection)', async () => {
            const name = 'c_' + pgSuffix;
            await storage.init(pgSettings(name), logger);
            await storage.setDefault();
            storage.close();
            await settle();
            const pg = require('../../runtime/project/storage/postgres');
            const listed = (await pg.listProjects(pgSettings())).map(p => p.name);
            expect(listed).to.include(name);
        });
    });
});
