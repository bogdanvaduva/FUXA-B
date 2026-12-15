const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const rxjs = require('rxjs');

// docs/specs/002-project-runtimes TASK-008: ?project=<name> in the views, sent with the project REST
// calls and the socket handshake; the 'not-running' message.

function load(relative, imports, globals) {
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

function runtimeProject(search, pathname) {
    return load('_helpers/runtime-project.ts', {}, { location: { search, pathname } }).RuntimeProject;
}

test('the project of the views is read from ?project=', () => {
    assert.equal(runtimeProject('?project=line-2', '/home').get(), 'line-2');
    assert.equal(runtimeProject('?x=1&project=%20b%20', '/view').get(), 'b');
    assert.equal(runtimeProject('', '/home').get(), null);
    assert.equal(runtimeProject('?project=', '/home').get(), null);
});

test('the editor never uses ?project=', () => {
    assert.equal(runtimeProject('?project=b', '/editor').get(), null);
    assert.equal(runtimeProject('?project=b', '/fuxa/editor/').get(), null);
});

test('the value is read once, the router may drop the query later', () => {
    const location = { search: '?project=b', pathname: '/home' };
    const RuntimeProject = load('_helpers/runtime-project.ts', {}, { location }).RuntimeProject;
    assert.equal(RuntimeProject.get(), 'b');
    location.search = '';
    assert.equal(RuntimeProject.get(), 'b');
});

function webapi(project) {
    const calls = [];
    const http = {
        get: (url, options) => { calls.push({ url, options }); return rxjs.of(null); },
        post: (url, body, options) => { calls.push({ url, options }); return rxjs.of(null); },
        delete: (url, options) => { calls.push({ url, options }); return rxjs.of(null); }
    };
    const exports = load('_services/rcgi/reswebapi.service.ts', {
        '@angular/core': { Injectable: () => () => {} },
        '@angular/common/http': { HttpHeaders: function () {}, HttpParams: function () {} },
        rxjs,
        '../../_helpers/endpointapi': { EndPointApi: { getURL: () => '/srv', getAppPath: () => '/home' } },
        '../../_helpers/runtime-project': { RuntimeProject: { get: () => project, query: () => (project ? { project } : {}) } }
    }, {});
    return { api: new exports.ResWebApiService(http, {}, {}), calls };
}

test('the project REST calls carry projectId for a named project', () => {
    const { api, calls } = webapi('b');
    api.getStorageProject();
    api.getStorageView('v1');
    assert.equal(calls[0].url, '/srv/api/project');
    assert.deepEqual({ ...calls[0].options.params }, { views: 'lazy', projectId: 'b' });
    assert.equal(calls[1].url, '/srv/api/project/view/v1');
    assert.deepEqual({ ...calls[1].options.params }, { projectId: 'b' });
});

test('the project REST calls are unchanged without a named project', () => {
    const { api, calls } = webapi(null);
    api.getStorageProject();
    api.getStorageView('v1');
    assert.deepEqual({ ...calls[0].options.params }, { views: 'lazy' });
    assert.deepEqual({ ...calls[1].options }, {});
});

test('the alarm, script and scheduler REST calls of the views name their project (spec 021)', () => {
    const { api, calls } = webapi('b');
    api.getSchedulerData('s1');
    api.setSchedulerData('s1', {});
    api.deleteSchedulerData('s1');
    api.runSysFunction('fn');
    api.setAlarmAck('a1').subscribe();
    api.getAlarmsHistory({ start: new Date(1), end: new Date(2) });
    assert.deepEqual(calls.map(c => c.url), ['/srv/api/scheduler', '/srv/api/scheduler', '/srv/api/scheduler',
        '/srv/api/runSysFunction', '/srv/api/alarmack', '/srv/api/alarmsHistory']);
    assert.deepEqual(calls.map(c => c.options.params.project), ['b', 'b', 'b', 'b', 'b', 'b']);
    assert.deepEqual({ ...calls[0].options.params }, { id: 's1', project: 'b' });
    const open = webapi(null);
    open.api.getSchedulerData('s1');
    open.api.runSysFunction('fn');
    assert.deepEqual({ ...open.calls[0].options.params }, { id: 's1' });
    assert.deepEqual({ ...open.calls[1].options.params }, {});
});

test('RuntimeProject.query names the project of the views, empty for the open project', () => {
    assert.deepEqual({ ...runtimeProject('?project=b', '/home').query() }, { project: 'b' });
    assert.deepEqual({ ...runtimeProject('', '/home').query() }, {});
});

function hmiService(project) {
    const opened = [];
    const handlers = {};
    const socket = { connected: true, on: (event, handler) => { handlers[event] = handler; }, emit() {}, close() {}, io: { on() {} } };
    const exports = load('_services/hmi.service.ts', {
        '@angular/core': { Injectable: () => () => {}, Output: () => () => {}, EventEmitter: rxjs.Subject },
        rxjs,
        'socket.io-client': { io: (url, options) => { opened.push(options); return socket; } },
        '../../environments/environment': { environment: { serverEnabled: true } },
        '../_models/hmi': { GaugeEventSetValueType: { add: 'add', remove: 'remove' } },
        '../_helpers/endpointapi': { EndPointApi: { getURL: () => '/api' } },
        '../_helpers/utils': { Utils: { getEnumKey: (e, value) => value } },
        '../_helpers/runtime-project': { RuntimeProject: { get: () => project } },
        '../_helpers/device-values-message': load('_helpers/device-values-message.ts', {})
    }, { location: { origin: 'http://localhost', pathname: '/home' } });
    const toasts = [];
    const toastr = {
        error: (message) => { const toast = { toastId: toasts.length + 1, message }; toasts.push(toast); return toast; },
        info: () => ({ onTap: new rxjs.Subject() }),
        clear() {}
    };
    const translate = { instant: (key, params) => params ? `${key} ${JSON.stringify(params)}` : key, get: () => rxjs.of('') };
    const projectService = { onLoadHmi: new rxjs.Subject(), getHmi: () => null, reload() {} };
    const hmi = new exports.HmiService(projectService, translate, { currentUser$: new rxjs.Subject() }, {}, {}, toastr);
    return { hmi, opened, handlers, toasts };
}

test('the socket handshake names the project of the views', () => {
    const named = hmiService('b');
    named.hmi.initSocket('tok');
    // vb=1: the client takes the grouped device-values (spec 021)
    assert.deepEqual({ ...named.opened[named.opened.length - 1].query }, { token: 'tok', vb: '1', project: 'b' });
    const open = hmiService(null);
    open.hmi.initSocket('tok');
    assert.deepEqual({ ...open.opened[open.opened.length - 1].query }, { token: 'tok', vb: '1' });
});

test('a not-running project-access shows the not-running message', () => {
    const r = hmiService('c');
    r.handlers['project-access']({ id: null, name: 'c', granted: false, reason: 'not-running' });
    assert.equal(r.toasts.length, 1);
    assert.equal(r.toasts[0].message, 'msg.project-access-not-running {"name":"c"}');
});
