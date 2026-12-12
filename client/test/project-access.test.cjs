const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const rxjs = require('rxjs');

// docs/specs/001-project-live-updates TASK-008: the actual HmiService handlers of 'project-access' and
// 'project-changed', with a fake socket.io connection and controlled Angular services.
function service(pathname = '/home') {
    const decorator = () => () => {};
    const angular = { Injectable: decorator, Output: decorator, EventEmitter: rxjs.Subject };
    const filename = path.join(__dirname, '../src/app/_services/hmi.service.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const handlers = {};
    const socket = {
        connected: true,
        on: (event, handler) => { handlers[event] = handler; },
        emit() {},
        close() {},
        io: { on() {} }
    };
    const imports = {
        '@angular/core': angular, rxjs,
        'socket.io-client': { io: () => socket },
        '../../environments/environment': { environment: { serverEnabled: true } },
        '../_models/hmi': { GaugeEventSetValueType: { add: 'add', remove: 'remove' } },
        '../_helpers/endpointapi': { EndPointApi: { getURL: () => '/api' } },
        '../_helpers/utils': { Utils: { getEnumKey: (e, value) => value } },
        '../_helpers/runtime-project': { RuntimeProject: { get: () => null } }
    };
    const exports = {};
    vm.runInNewContext(result.outputText, {
        exports, console, URL, setTimeout, clearTimeout,
        location: { origin: 'http://localhost', pathname },
        require: name => imports[name] || {}
    }, { filename });
    const reloads = [];
    const toasts = [];
    const project = { onLoadHmi: new rxjs.Subject(), getHmi: () => null, reload: () => reloads.push(true) };
    const translate = { instant: (key, params) => params ? `${key} ${JSON.stringify(params)}` : key, get: () => rxjs.of('') };
    let nextToastId = 1;
    const toastr = {
        error: (message, title, options) => {
            const toast = { toastId: nextToastId++, message, options, open: true };
            toasts.push(toast);
            return toast;
        },
        info: (message) => ({ onTap: new rxjs.Subject(), message }),
        clear: (id) => toasts.filter(toast => toast.toastId === id).forEach(toast => { toast.open = false; })
    };
    const auth = { currentUser$: new rxjs.Subject() };
    const hmi = new exports.HmiService(project, translate, auth, {}, {}, toastr);
    return {
        hmi, reloads, toasts,
        access: (message) => handlers['project-access'](message),
        changed: (message) => handlers['project-changed'](message),
        open: () => toasts.filter(toast => toast.open)
    };
}

test('the first project-access sets the current project without reload or toast', () => {
    const r = service();
    r.access({ id: 3, name: 'a', granted: true });
    assert.deepEqual({ ...r.hmi.currentProject }, { id: 3, name: 'a' });
    assert.equal(r.hmi.onProjectAccess.value.id, 3);
    assert.equal(r.reloads.length, 0);
    assert.equal(r.toasts.length, 0);
});

test('a project-access of another project reloads the view', () => {
    const r = service();
    r.access({ id: 3, name: 'a', granted: true });
    r.access({ id: 5, name: 'b', granted: true });
    assert.equal(r.reloads.length, 1);
    assert.equal(r.hmi.currentProject.id, 5);
});

test('in the editor a project switch shows the existing reload prompt instead of reloading', () => {
    const r = service('/editor');
    r.access({ id: 3, name: 'a', granted: true });
    r.access({ id: 5, name: 'b', granted: true });
    assert.equal(r.reloads.length, 0);
});

test('a project-access of the same project after a reconnect does not reload', () => {
    const r = service();
    r.access({ id: 3, name: 'a', granted: true });
    r.hmi.initSocket('another-token');
    r.access({ id: 3, name: 'a', granted: true });
    assert.equal(r.reloads.length, 0);
});

test('a denied project-access shows a persistent no-access toast, closed by a later grant', () => {
    const r = service();
    r.access({ id: 3, name: 'a', granted: false, reason: 'forbidden' });
    assert.equal(r.open().length, 1);
    assert.equal(r.open()[0].message, 'msg.project-access-denied {"name":"a"}');
    assert.equal(r.open()[0].options.disableTimeOut, true);
    r.access({ id: 3, name: 'a', granted: true });
    assert.equal(r.open().length, 0);
});

test('an unavailable project-access shows the unavailable message once', () => {
    const r = service();
    r.access({ id: null, name: '', granted: false, reason: 'unavailable' });
    r.access({ id: null, name: '', granted: false, reason: 'unavailable' });
    assert.deepEqual(r.open().map(toast => toast.message), ['msg.project-access-unavailable']);
});

test('project-changed of another project is ignored, of the current one or without project reloads as before', () => {
    const r = service();
    r.access({ id: 3, name: 'a', granted: true });
    r.changed({ tables: ['views'], project: { id: 5, name: 'b' } });
    assert.equal(r.reloads.length, 0);
    r.changed({ tables: ['views'] });
    assert.equal(r.reloads.length, 1);
    r.changed({ tables: ['views'], project: { id: 3, name: 'a' } });
    assert.equal(r.reloads.length, 2);
});
