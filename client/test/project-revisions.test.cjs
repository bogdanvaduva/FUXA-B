const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const rxjs = require('rxjs');

// docs/specs/003-editing-together TASK-004: the editor saves with the revision of what it loaded,
// and shows the conflict message on a 409.

function load(relative, imports, globals = {}) {
    const filename = path.join(__dirname, '../src/app', relative);
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const exports = {};
    vm.runInNewContext(result.outputText, Object.assign({
        exports, console, URL, URLSearchParams, setTimeout, clearTimeout,
        require: name => (imports && imports[name]) || {}
    }, globals), { filename });
    return exports;
}

const helper = load('_helpers/project-revisions.ts', {});

test('the client key rule is the server one, for every command', () => {
    const server = require('../../server/runtime/project/revisions.js');
    assert.deepEqual([...helper.REVISION_COMMANDS].sort(), Object.keys(server.COMMANDS).sort());
    for (const cmd of helper.REVISION_COMMANDS) {
        const data = { id: 'i1', name: 'n1' };
        assert.equal(helper.revisionKey(cmd, data), server.keyOf(server.sectionOf(cmd, data)), cmd);
    }
    assert.equal(helper.revisionKey('set-view', {}), null);
    assert.equal(helper.revisionKey('unknown', { id: 'x' }), null);
});

function webapi(options = {}) {
    const posts = [];
    const gets = [];
    const reloads = [];
    const toasts = [];
    const http = {
        get: (url, requestOptions) => {
            gets.push({ url, options: requestOptions });
            if (url.endsWith('/api/project/revisions')) {
                return options.revisionsError ? rxjs.throwError(() => ({ status: 404 })) : rxjs.of({ revisions: { 'views:v1': 'r1' } });
            }
            return rxjs.of({ hmi: {} });
        },
        post: (url, body) => {
            posts.push(JSON.parse(JSON.stringify(body)));
            const answer = options.answers && options.answers.shift();
            if (answer && answer.status) {
                return rxjs.throwError(() => answer);
            }
            return rxjs.of(answer || {});
        }
    };
    const toastr = {
        error: (message, title, config) => {
            const toast = { message, config, onTap: new rxjs.Subject() };
            toasts.push(toast);
            return toast;
        }
    };
    const translate = { instant: (key, params) => `${key} ${JSON.stringify(params)}` };
    const exports = load('_services/rcgi/reswebapi.service.ts', {
        '@angular/core': { Injectable: () => () => {} },
        '@angular/common/http': { HttpHeaders: function (init) { this.init = init; }, HttpParams: function () {} },
        rxjs,
        '../../_helpers/endpointapi': { EndPointApi: { getURL: () => '/srv', getAppPath: () => options.path || '/editor' } },
        '../../_helpers/runtime-project': { RuntimeProject: { get: () => null } },
        '../../_helpers/project-revisions': helper
    }, { location: { reload: () => reloads.push(true) } });
    const api = new exports.ResWebApiService(http, translate, toastr);
    return { api, posts, gets, toasts, reloads };
}

const run = (observable) => rxjs.firstValueFrom(observable);

test('the editor sends the loaded revision and keeps the one of the answer', async () => {
    const r = webapi({ answers: [{ key: 'views:v1', rev: 'r2' }, { key: 'views:v1', rev: 'r3' }, { key: 'views:v2', rev: 'n1' }] });
    await run(r.api.getStorageProject());
    await run(r.api.setServerProjectData('set-view', { id: 'v1' }));
    await run(r.api.setServerProjectData('set-view', { id: 'v1' }));
    await run(r.api.setServerProjectData('set-view', { id: 'v2' }));
    assert.equal(r.posts[0].rev, 'r1');
    assert.equal(r.posts[1].rev, 'r2');
    assert.equal('rev' in r.posts[2], false);       // a new view: no revision known
});

test('a delete forgets the revision of the item', async () => {
    const r = webapi({ answers: [{ key: 'views:v1', rev: '' }, {}] });
    await run(r.api.getStorageProject());
    await run(r.api.setServerProjectData('del-view', { id: 'v1' }));
    await run(r.api.setServerProjectData('set-view', { id: 'v1' }));
    assert.equal(r.posts[0].rev, 'r1');
    assert.equal('rev' in r.posts[1], false);
});

test('a conflict shows the message once with a reload action and passes the error on', async () => {
    const conflict = { status: 409, error: { error: 'conflict', key: 'views:v1', rev: 'rX' } };
    const r = webapi({ answers: [conflict, Object.assign({}, conflict)] });
    await run(r.api.getStorageProject());
    await assert.rejects(run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' })), err => err.status === 409);
    await assert.rejects(run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' })), err => err.status === 409);
    assert.equal(r.toasts.length, 1);
    assert.equal(r.toasts[0].message, 'msg.project-save-conflict {"name":"Main"}');
    assert.equal(r.toasts[0].config.disableTimeOut, true);
    r.toasts[0].onTap.next();
    assert.equal(r.reloads.length, 1);
});

test('no revision is sent when the server has none, or outside the editor', async () => {
    const older = webapi({ revisionsError: true });
    await run(older.api.getStorageProject());
    await run(older.api.setServerProjectData('set-view', { id: 'v1' }));
    assert.equal('rev' in older.posts[0], false);
    const view = webapi({ path: '/home' });
    await run(view.api.getStorageProject());
    await run(view.api.setServerProjectData('set-view', { id: 'v1' }));
    assert.equal('rev' in view.posts[0], false);
});

test('the revisions request skips the sign-out on 401 (no reload loop before signing in)', async () => {
    const r = webapi();
    await run(r.api.getStorageProject());
    const request = r.gets.find(get => get.url.endsWith('/api/project/revisions'));
    assert.ok(request, 'revisions requested');
    assert.equal(request.options.headers.init['Skip-Error'], 'true');
});

// A fake server that checks the revision like server/api/projects (409 on a stale one) and answers later,
// as a real round trip does.
function revServer(r, store) {
    let counter = 0;
    const seen = [];
    r.api['http'].post = (url, body) => rxjs.defer(() => {
        const sent = JSON.parse(JSON.stringify(body));
        seen.push(sent);
        const key = `views:${sent.data.id}`;
        if (sent.rev !== undefined && store[key] !== undefined && sent.rev !== store[key]) {
            return rxjs.timer(20).pipe(rxjs.switchMap(() => rxjs.throwError(() => ({ status: 409, error: { error: 'conflict', key, rev: store[key] } }))));
        }
        store[key] = `s${++counter}`;
        const answer = { key, rev: store[key] };
        return rxjs.timer(20).pipe(rxjs.map(() => answer));
    });
    return seen;
}

test('two quick saves of one view are sent one after the other, each with the revision of the answer before', async () => {
    const r = webapi();
    await run(r.api.getStorageProject());
    const store = { 'views:v1': 'r1' };
    const seen = revServer(r, store);
    // e.g. "Chart to show" then "Date range" in the Property panel within one round trip
    const results = await Promise.all([
        run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' })),
        run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' })),
        run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' }))
    ]);
    assert.deepEqual(results.map(res => res.rev), ['s1', 's2', 's3']);
    assert.deepEqual(seen.map(s => s.rev), ['r1', 's1', 's2']);
    assert.equal(r.toasts.length, 0);
    // the queue is empty again: the next save goes out at once with the last revision
    await run(r.api.setServerProjectData('set-view', { id: 'v1' }));
    assert.equal(seen[3].rev, 's3');
});

test('saves of different items do not wait for each other', async () => {
    const r = webapi();
    await run(r.api.getStorageProject());
    const seen = revServer(r, { 'views:v1': 'r1' });
    const first = run(r.api.setServerProjectData('set-view', { id: 'v1' }));
    const second = run(r.api.setServerProjectData('set-view', { id: 'v2' }));
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(seen.length, 2);           // both sent before either answered
    await Promise.all([first, second]);
});

test('a change by another user is still a conflict, and a failed save does not block the next one', async () => {
    const r = webapi();
    await run(r.api.getStorageProject());
    const store = { 'views:v1': 'other' };  // saved by someone else since this editor loaded it
    const seen = revServer(r, store);
    const first = run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' }));
    const second = run(r.api.setServerProjectData('set-view', { id: 'v1', name: 'Main' }));
    await assert.rejects(first, err => err.status === 409);
    await assert.rejects(second, err => err.status === 409);
    assert.deepEqual(seen.map(s => s.rev), ['r1', 'r1']);
    assert.equal(r.toasts.length, 1);
    assert.equal(r.toasts[0].message, 'msg.project-save-conflict {"name":"Main"}');
});

test('an unsubscribed save releases the queue', async () => {
    const r = webapi();
    await run(r.api.getStorageProject());
    const seen = revServer(r, { 'views:v1': 'r1' });
    const sub = r.api.setServerProjectData('set-view', { id: 'v1' }).subscribe();
    sub.unsubscribe();
    await run(r.api.setServerProjectData('set-view', { id: 'v1' }));
    assert.equal(seen[seen.length - 1].rev, 'r1');
});
