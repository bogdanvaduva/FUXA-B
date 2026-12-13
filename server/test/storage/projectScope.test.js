'use strict';

/**
 * Per-request project scope (?projectId=) in the single-store model:
 * - a write to another project than the active one goes to the storage of that project only:
 *   the in-memory data and the running runtime (runtime.update / restart) are the active project's
 * - ?projectId= naming the active project behaves like no scope
 * - PostgreSQL change notifications carry the changed project ids and the instances running
 *   another project ignore them
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');

describe('Project scope (?projectId=)', function () {
    this.timeout(30000);
    let expect, prjstorage, project, workDir, logger, pidDefault, pid2;

    const sqliteSettings = (name) => ({ workDir: workDir, storage: Object.assign({ type: 'sqlite' }, name ? { project: name } : {}) });
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));
    const storedNames = async (table, pid) => (await prjstorage.getSection(table, null, pid)).map(r => r.name);

    before(async function () {
        expect = (await import('chai')).expect;
    });

    beforeEach(async () => {
        for (const mod of ['../../runtime/project/prjstorage', '../../runtime/project/index', '../../api/projects']) {
            delete require.cache[require.resolve(mod)];
        }
        prjstorage = require('../../runtime/project/prjstorage');
        project = require('../../runtime/project/index');
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-prj-scope-'));
        logger = { info: () => {}, warn: () => {}, error: () => {} };
        // default project (active) and project 'p2' in the same store
        await project.init(sqliteSettings(), logger, {});
        await prjstorage.switchTo(sqliteSettings('p2'), { empty: true, title: 'P2' });
        await prjstorage.switchTo(sqliteSettings(), { use: true });
        await project.load();
        pidDefault = await project.getProjectIdByName('');
        pid2 = await project.getProjectIdByName('p2');
    });

    afterEach(async () => {
        try { prjstorage.close(); } catch (_) {}
        await settle();
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    });

    describe('runtime project', () => {
        it('maps the active project to no scope and keeps another project', async () => {
            expect(pidDefault).to.be.a('number');
            expect(pid2).to.be.a('number').and.not.equal(pidDefault);
            expect(await project.resolveRuntimeScope(undefined)).to.equal(undefined);
            expect(await project.resolveRuntimeScope(pidDefault)).to.equal(undefined);
            expect(await project.resolveRuntimeScope(pid2)).to.equal(pid2);
        });

        it('writes another project to its storage only, not to the in-memory active project', async () => {
            const Cmd = project.ProjectDataCmdType;
            await project.setProjectData(Cmd.SetDevice, { id: 'd_p2', name: 'P2 device', tags: {} }, pid2);
            expect(project.getDevices()).to.not.have.property('d_p2');
            expect(await storedNames(prjstorage.TableType.DEVICES, pid2)).to.include('d_p2');
            expect(await storedNames(prjstorage.TableType.DEVICES)).to.not.include('d_p2');

            await project.setProjectData(Cmd.SetAlarm, { name: 'a_p2', property: { variableId: 't1' } }, pid2);
            // getAlarms resolves undefined when the project has no alarms
            expect(((await project.getAlarms()) || []).map(a => a.name)).to.not.include('a_p2');
            expect(((await project.getAlarms(pid2)) || []).map(a => a.name)).to.include('a_p2');

            // delete in the other project: the stored row goes, even if the active project has no such device
            await project.setProjectData(Cmd.DelDevice, { id: 'd_p2' }, pid2);
            expect(await storedNames(prjstorage.TableType.DEVICES, pid2)).to.not.include('d_p2');
        });

        it('deletes the stored row of the active project even when it is not in memory', async () => {
            const Cmd = project.ProjectDataCmdType;
            // stored only (e.g. written by another instance), the in-memory data do not have them
            await prjstorage.setSection({ table: prjstorage.TableType.VIEWS, name: 'v_gone', value: { id: 'v_gone', name: 'Gone' } });
            await prjstorage.setSection({ table: prjstorage.TableType.TEXTS, name: 't_gone', value: { id: 't_gone', name: 'Gone' } });
            await project.setProjectData(Cmd.DelView, { id: 'v_gone' });
            await project.setProjectData(Cmd.DelText, { id: 't_gone' });
            expect(await storedNames(prjstorage.TableType.VIEWS)).to.not.include('v_gone');
            expect(await storedNames(prjstorage.TableType.TEXTS)).to.not.include('t_gone');
        });

        it('still updates the in-memory data of the active project without scope', async () => {
            await project.setProjectData(project.ProjectDataCmdType.SetDevice, { id: 'd_act', name: 'Active device', tags: {} });
            expect(project.getDevices()).to.have.property('d_act');
            expect(await storedNames(prjstorage.TableType.DEVICES)).to.include('d_act');
        });

        it('resolves the lazy views of another project from its own saved views', async () => {
            await prjstorage.setSections([{ table: prjstorage.TableType.VIEWS, name: 'v_p2', value: { id: 'v_p2', name: 'P2 view', items: { x: 1 } } }], pid2);
            await project.setProject({ hmi: { views: [{ id: 'v_p2', name: 'P2 view', lazy: true }] } }, pid2);
            const views = (await prjstorage.getSection(prjstorage.TableType.VIEWS, null, pid2)).map(r => JSON.parse(r.value));
            expect(views).to.have.length(1);
            expect(views[0]).to.include({ id: 'v_p2' });
            expect(views[0].items).to.deep.equal({ x: 1 });
            expect(views[0]).to.not.have.property('lazy');
            // the active project is untouched
            expect(await storedNames(prjstorage.TableType.VIEWS)).to.not.include('v_p2');
        });

        it('rejects a lazy view unknown in the target project', async () => {
            let error;
            try {
                await project.setProject({ hmi: { views: [{ id: 'missing', lazy: true }] } }, pid2);
            } catch (err) {
                error = err;
            }
            expect(error).to.include({ code: 'lazy_view_not_found' });
        });
    });

    describe('API /api/project, /api/projectData', () => {
        let server, runtime, updates, restarts, reloads;

        async function call(method, route, body) {
            return new Promise((resolve, reject) => {
                const req = http.request({ host: '127.0.0.1', port: server.address().port, method: method, path: route, headers: { 'Content-Type': 'application/json' } }, res => {
                    let data = '';
                    res.on('data', c => { data += c; });
                    res.on('end', () => resolve({ status: res.statusCode, body: data }));
                });
                req.on('error', reject);
                req.end(body ? JSON.stringify(body) : undefined);
            });
        }

        beforeEach(async () => {
            updates = [];
            restarts = 0;
            reloads = [];
            runtime = {
                projectRuntimes: { reloadProject: async (pid) => { reloads.push(pid); } },
                settings: sqliteSettings(), logger: logger, project: project,
                update: async (cmd, data) => { updates.push(cmd); },
                restart: async () => { restarts++; },
            };
            const projectsApi = require('../../api/projects');
            projectsApi.init(runtime, (req, res, next) => next(), () => -1);
            const app = express();
            app.use(express.json());
            app.use(projectsApi.app());
            server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        });

        afterEach(async () => {
            await new Promise(resolve => server.close(resolve));
        });

        const setDevice = (id) => ({ cmd: project.ProjectDataCmdType.SetDevice, data: { id: id, name: id, tags: {} } });

        it('does not apply a change of another project to the runtime', async () => {
            const res = await call('POST', '/api/projectData?projectId=p2', setDevice('d_api_p2'));
            expect(res.status).to.equal(200);
            expect(updates).to.deep.equal([]);
            expect(project.getDevices()).to.not.have.property('d_api_p2');
            expect(await storedNames(prjstorage.TableType.DEVICES, pid2)).to.include('d_api_p2');
            // 002 TASK-006: a project runtime of that project reloads its devices
            expect(reloads).to.deep.equal([pid2]);
        });

        it('reloads a project runtime only for a device change of its project', async () => {
            const res = await call('POST', '/api/projectData?projectId=p2', { cmd: project.ProjectDataCmdType.SetText, data: { id: 'x', name: 'x' } });
            expect(res.status).to.equal(200);
            expect(reloads).to.deep.equal([]);
            await call('POST', '/api/projectData', setDevice('d_api_open'));
            expect(reloads).to.deep.equal([]);
        });

        it('applies a change of the active project, with or without ?projectId=', async () => {
            expect((await call('POST', '/api/projectData', setDevice('d_api_1'))).status).to.equal(200);
            expect((await call('POST', '/api/projectData?projectId=default', setDevice('d_api_2'))).status).to.equal(200);
            expect(updates).to.have.length(2);
            expect(project.getDevices()).to.include.keys('d_api_1', 'd_api_2');
        });

        it('restarts the runtime only when the saved project is the active one', async () => {
            expect((await call('POST', '/api/project?projectId=p2', { hmi: { views: [] } })).status).to.equal(200);
            expect(restarts).to.equal(0);
            expect(reloads).to.deep.equal([pid2]);
            expect((await call('POST', '/api/project', { hmi: { views: [] } })).status).to.equal(200);
            expect(restarts).to.equal(1);
        });
    });
});

describe('PostgreSQL change notification scope', function () {
    let expect, postgres;

    before(async function () {
        expect = (await import('chai')).expect;
        postgres = require('../../runtime/project/storage/postgres');
    });

    it('applies a change that lists the project in use', () => {
        expect(postgres.isChangeForProject({ tables: ['alarms'], projects: [3] }, 3)).to.equal(true);
        expect(postgres.isChangeForProject({ tables: ['alarms'], projects: ['3'] }, 3)).to.equal(true);
    });

    it('ignores a change of other projects', () => {
        expect(postgres.isChangeForProject({ tables: ['alarms'], projects: [4] }, 3)).to.equal(false);
        expect(postgres.isChangeForProject({ tables: ['alarms'], projects: [] }, 3)).to.equal(false);
    });

    it('applies a change without project ids (not project-scoped or older FUXA)', () => {
        expect(postgres.isChangeForProject({ tables: ['alarms'] }, 3)).to.equal(true);
        expect(postgres.isChangeForProject(null, 3)).to.equal(true);
    });
});
