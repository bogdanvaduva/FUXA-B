'use strict';

/**
 * TASK-002 of docs/specs/003-editing-together: a save based on an outdated revision is refused.
 * Real SQLite project store, real api/projects, AC-1 to AC-5 and AC-8 of the PRD.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const assert = require('assert');

describe('Project revisions API (003 TASK-002)', function () {
    this.timeout(30000);
    let prjstorage, project, revisionsModule, workDir, server, updates, pid2, updateError;

    const sqliteSettings = (name) => ({ workDir: workDir, storage: Object.assign({ type: 'sqlite' }, name ? { project: name } : {}) });

    function call(method, route, body) {
        return new Promise((resolve, reject) => {
            const req = http.request({ host: '127.0.0.1', port: server.address().port, method: method, path: route, headers: { 'Content-Type': 'application/json' } }, res => {
                let data = '';
                res.on('data', c => { data += c; });
                res.on('end', () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null }));
            });
            req.on('error', reject);
            req.end(body ? JSON.stringify(body) : undefined);
        });
    }

    const view = (content) => ({ id: 'v1', name: 'Main', svgcontent: content });
    const save = (data, rev, query = '') => call('POST', '/api/projectData' + query, Object.assign({ cmd: 'set-view', data }, rev === undefined ? {} : { rev }));

    beforeEach(async () => {
        for (const mod of ['../../runtime/project/prjstorage', '../../runtime/project/index', '../../api/projects']) {
            delete require.cache[require.resolve(mod)];
        }
        prjstorage = require('../../runtime/project/prjstorage');
        project = require('../../runtime/project/index');
        revisionsModule = require('../../runtime/project/revisions');
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-prj-rev-'));
        const logger = { info: () => {}, warn: () => {}, error: () => {} };
        await project.init(sqliteSettings(), logger, {});
        await prjstorage.switchTo(sqliteSettings('p2'), { empty: true, title: 'P2' });
        await prjstorage.switchTo(sqliteSettings(), { use: true });
        await project.load();
        pid2 = await project.getProjectIdByName('p2');
        updates = [];
        updateError = null;
        const runtime = {
            settings: sqliteSettings(), logger: logger, project: project,
            update: async (cmd) => { updates.push(cmd); if (updateError) { throw updateError; } },
            restart: async () => { if (updateError) { throw undefined; } }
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
        try { prjstorage.close(); } catch (_) {}
        await new Promise(resolve => setTimeout(resolve, 60));
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    });

    it('answers with the new revision when the runtime fails to apply a saved change', async () => {
        updateError = new Error('scheduler down');
        const res = await save(view('a'));
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.key, 'views:v1');
        assert.strictEqual(res.body.rev, await revisionsModule.create(prjstorage).revisionOf('views', 'v1'));
    });

    it('answers a project save when the runtime fails to restart', async () => {
        updateError = new Error('restart failed');      // runtime.restart rejects without a reason
        const res = await call('POST', '/api/project', { version: '1.01', hmi: { layout: {}, views: [] }, devices: {} });
        assert.strictEqual(res.status, 200);
    });

    it('AC-1: lists the revision of every item of the project', async () => {
        const saved = await save(view('a'));
        const res = await call('GET', '/api/project/revisions');
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.revisions['views:v1'], saved.body.rev);
        assert.ok(Object.keys(res.body.revisions).every(key => !key.startsWith('devicesSecurity:')));
    });

    it('AC-2: refuses a save based on an outdated revision and keeps the stored content', async () => {
        const r1 = (await save(view('base'))).body.rev;
        const e1 = await save(view('from E1'), r1);
        assert.strictEqual(e1.status, 200);
        const r2 = e1.body.rev;
        assert.notStrictEqual(r2, r1);
        const e2 = await save(view('from E2'), r1);
        assert.strictEqual(e2.status, 409);
        assert.deepStrictEqual(e2.body, { error: 'conflict', message: 'views:v1 was changed by someone else', key: 'views:v1', rev: r2 });
        const stored = JSON.parse((await prjstorage.getSection('views', 'v1'))[0].value);
        assert.strictEqual(stored.svgcontent, 'from E1');
        // the runtime applied E1 only (the base save and E1)
        assert.deepStrictEqual(updates, ['set-view', 'set-view']);
    });

    it('AC-3: accepts the next save with the revision of the last answer', async () => {
        const r1 = (await save(view('a'))).body.rev;
        const r2 = (await save(view('b'), r1)).body.rev;
        const r3 = await save(view('c'), r2);
        assert.strictEqual(r3.status, 200);
        assert.deepStrictEqual(Object.keys(r3.body), ['key', 'rev']);
    });

    it('AC-4: a save without a revision is written as before', async () => {
        await save(view('a'));
        const res = await save(view('b'));
        assert.strictEqual(res.status, 200);
        assert.strictEqual(JSON.parse((await prjstorage.getSection('views', 'v1'))[0].value).svgcontent, 'b');
    });

    it('AC-5: refuses a delete based on an outdated revision, accepts the delete of a deleted item', async () => {
        const r1 = (await save(view('a'))).body.rev;
        await save(view('b'), r1);
        const del = await call('POST', '/api/projectData', { cmd: 'del-view', data: { id: 'v1' }, rev: r1 });
        assert.strictEqual(del.status, 409);
        assert.strictEqual((await prjstorage.getSection('views', 'v1')).length, 1);
        const current = (await call('GET', '/api/project/revisions')).body.revisions['views:v1'];
        assert.strictEqual((await call('POST', '/api/projectData', { cmd: 'del-view', data: { id: 'v1' }, rev: current })).status, 200);
        assert.strictEqual((await prjstorage.getSection('views', 'v1')).length, 0);
        assert.strictEqual((await call('POST', '/api/projectData', { cmd: 'del-view', data: { id: 'v1' }, rev: current })).status, 200);
    });

    it('a new item saved with an empty revision is accepted once', async () => {
        assert.strictEqual((await save(view('new'), '')).status, 200);
        assert.strictEqual((await save(view('other'), '')).status, 409);
    });

    it('two saves with the same revision at the same time: one wins, one conflicts', async () => {
        const r1 = (await save(view('a'))).body.rev;
        const results = await Promise.all([save(view('x'), r1), save(view('y'), r1)]);
        assert.deepStrictEqual(results.map(r => r.status).sort(), [200, 409]);
    });

    it('checks the revision in the project named by ?projectId=', async () => {
        const r1 = (await save(view('a'), undefined, '?projectId=p2')).body.rev;
        await save(view('b'), r1, '?projectId=p2');
        assert.strictEqual((await save(view('c'), r1, '?projectId=p2')).status, 409);
        // the open project has no view v1: its revision is ''
        assert.strictEqual((await save(view('c'), '')).status, 200);
        const p2revs = (await call('GET', '/api/project/revisions?projectId=p2')).body.revisions;
        assert.strictEqual(p2revs['views:v1'], revisionsModule.hash((await prjstorage.getSection('views', 'v1', pid2))[0].value));
    });

    it('AC-8: the revision is the hash of the stored row, the same for every reader of the store', async () => {
        const answer = (await save(view('a'))).body.rev;
        const row = (await prjstorage.getSection('views', 'v1'))[0];
        assert.strictEqual(answer, revisionsModule.hash(row.value));
    });
});
