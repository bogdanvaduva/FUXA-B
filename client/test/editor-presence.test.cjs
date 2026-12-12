const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const rxjs = require('rxjs');

// docs/specs/003-editing-together TASK-005: the editor reports its view, and gets the other editors

function hmiService() {
    const filename = path.join(__dirname, '../src/app/_services/hmi.service.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const handlers = {};
    const emitted = [];
    const socket = {
        id: 'me', connected: true,
        on: (event, handler) => { handlers[event] = handler; },
        emit: (event, data) => emitted.push([event, JSON.parse(JSON.stringify(data === undefined ? null : data))]),
        close() {},
        io: { on() {} }
    };
    const imports = {
        '@angular/core': { Injectable: () => () => {}, Output: () => () => {}, EventEmitter: rxjs.Subject },
        rxjs,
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
        location: { origin: 'http://localhost', pathname: '/editor' },
        require: name => imports[name] || {}
    }, { filename });
    const translate = { instant: (key) => key, get: () => rxjs.of('') };
    const project = { onLoadHmi: new rxjs.Subject(), getHmi: () => null, reload() {} };
    const toastr = { error: () => ({}), info: () => ({ onTap: new rxjs.Subject() }), clear() {} };
    const adapter = { resolveAdapterTagsId: (ids) => ids };
    const hmi = new exports.HmiService(project, translate, { currentUser$: new rxjs.Subject() }, adapter, adapter, toastr);
    hmi.initSocket('tok');
    return { hmi, handlers, emitted };
}

test('the editor reports the view it edits, and again after a reconnection', () => {
    const r = hmiService();
    r.hmi.reportEditing('v1');
    assert.deepEqual(r.emitted.filter(([event]) => event === 'editor-presence'), [['editor-presence', { viewId: 'v1' }]]);
    r.handlers['connect']();
    assert.deepEqual(r.emitted.filter(([event]) => event === 'editor-presence').pop(), ['editor-presence', { viewId: 'v1' }]);
    r.hmi.reportEditing(null);
    assert.deepEqual(r.emitted.filter(([event]) => event === 'editor-presence').pop(), ['editor-presence', { viewId: null }]);
    const before = r.emitted.length;
    r.handlers['connect']();
    assert.equal(r.emitted.filter(([event], index) => index >= before && event === 'editor-presence').length, 0);
});

test('the other editors of the project are published, without this editor', () => {
    const r = hmiService();
    r.handlers['editor-presence']({ editors: [{ id: 'me', user: 'admin', viewId: 'v1' }, { id: 'o1', user: 'bob', viewId: 'v1' }] });
    assert.deepEqual(JSON.parse(JSON.stringify(r.hmi.editorPresence$.value)), [{ id: 'o1', user: 'bob', viewId: 'v1' }]);
    r.handlers['editor-presence']({});
    assert.deepEqual(JSON.parse(JSON.stringify(r.hmi.editorPresence$.value)), []);
});
