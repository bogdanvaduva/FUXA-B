const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

// Load RepeaterComponent with every import stubbed: only the pure navigation
// destination resolution is exercised. The hmi enum and Utils.getEnumKey are
// stubbed faithfully (saved events carry the enum KEY, e.g. 'onpage').
function loadRepeaterComponent() {
    const filename = path.join(__dirname, '../src/app/gauges/controls/repeater/repeater.component.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const decorator = () => () => {};
    const angular = { Component: decorator, Injectable: decorator };
    const anyStub = new Proxy(function () {}, {
        get: (target, prop) => prop === Symbol.toPrimitive ? () => '' : anyStub,
        apply: () => anyStub
    });
    const gaugeEventActionType = {
        onpage: 'shapes.event-onpage',
        onwindow: 'shapes.event-onwindow',
        onOpenTab: 'shapes.event-onopentab',
        ondialog: 'shapes.event-ondialog',
        oniframe: 'shapes.event-oniframe',
        oncard: 'shapes.event-oncard',
        onSetValue: 'shapes.event-onsetvalue',
        onToggleValue: 'shapes.event-ontogglevalue',
        onSetInput: 'shapes.event-onsetinput',
        onclose: 'shapes.event-onclose',
        onRunScript: 'shapes.event-onrunscript',
        onViewToPanel: 'shapes.event-onViewToPanel',
        onMonitor: 'shapes.event-onmonitor'
    };
    const utils = new Proxy({
        getEnumKey: (enumObj, value) => Object.keys(enumObj).find(key => enumObj[key] === value)
    }, { get: (target, prop) => prop in target ? target[prop] : anyStub });
    const requireStub = id => {
        if (id === '@angular/core') {
            return angular;
        }
        if (id.includes('gauge-base')) {
            return { GaugeBaseComponent: class {} };
        }
        if (id.includes('_models/hmi')) {
            return new Proxy({ GaugeEventActionType: gaugeEventActionType }, { get: (target, prop) => prop in target ? target[prop] : anyStub });
        }
        if (id.includes('_helpers/utils')) {
            return { Utils: utils };
        }
        return anyStub;
    };
    const exports = {};
    vm.runInNewContext(result.outputText, { exports, console, require: requireStub }, { filename });
    return exports.RepeaterComponent;
}

const RepeaterComponent = loadRepeaterComponent();
const resolve = (action, actparam, values) => RepeaterComponent.resolveNavigationParam(action, actparam, values);

test('a navigation destination of exactly @field resolves from the item field', () => {
    const values = { '@view': 'Bazine', '@label': 'Bazine' };
    for (const action of ['onpage', 'onwindow', 'ondialog', 'oncard', 'onViewToPanel']) {
        assert.equal(resolve(action, '@view', values), 'Bazine', action);
    }
    assert.equal(resolve('onpage', '@view', { '@view': 'v_123' }), 'v_123', 'view ids resolve too');
    assert.equal(resolve('onpage', '@view', { '@view': 42 }), '42', 'non-string field values are stringified');
});

test('a fixed destination is returned unchanged', () => {
    const values = { '@view': 'Bazine' };
    assert.equal(resolve('onpage', 'v_123', values), 'v_123');
    assert.equal(resolve('onpage', 'Bazine', values), 'Bazine');
    assert.equal(resolve('onpage', '', values), '');
    assert.equal(resolve('onpage', null, values), null);
    assert.equal(resolve('onpage', undefined, values), undefined);
});

test('a missing or empty field leaves the placeholder (the click opens nothing)', () => {
    assert.equal(resolve('onpage', '@view', {}), '@view');
    assert.equal(resolve('onpage', '@view', { '@view': null }), '@view');
    assert.equal(resolve('onpage', '@view', { '@view': undefined }), '@view');
    assert.equal(resolve('onpage', '@view', { '@view': '' }), '@view');
    assert.equal(resolve('onpage', '@view', { '@view': '   ' }), '@view');
    assert.equal(resolve('onpage', '@view', null), '@view');
    assert.equal(resolve('onpage', '@view', undefined), '@view');
});

test('non-navigation actions are never resolved', () => {
    const values = { '@view': 'Bazine' };
    for (const action of ['onSetValue', 'onToggleValue', 'onSetInput', 'oniframe', 'onOpenTab', 'onMonitor', 'onRunScript', 'onclose']) {
        assert.equal(resolve(action, '@view', values), '@view', action);
    }
});

test('destinations that merely contain a placeholder are not resolved', () => {
    const values = { '@view': 'Bazine' };
    assert.equal(resolve('onpage', 'page_@view', values), 'page_@view');
    assert.equal(resolve('onpage', '@view/x', values), '@view/x');
});
