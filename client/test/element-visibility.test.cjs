const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

// Load GaugesManager with every import stubbed: only the pure visibility decision is exercised.
function loadGaugesManager() {
    const filename = path.join(__dirname, '../src/app/gauges/gauges.component.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const decorator = () => () => {};
    const angular = { Injectable: decorator, Output: decorator, EventEmitter: class {} };
    const anyStub = new Proxy(function () {}, {
        get: (target, prop) => prop === Symbol.toPrimitive ? () => '' : anyStub,
        apply: () => anyStub,
        construct: () => ({})
    });
    const exports = {};
    vm.runInNewContext(result.outputText, {
        exports,
        console,
        require: id => id === '@angular/core' ? angular : anyStub
    }, { filename });
    return exports.GaugesManager;
}

const GaugesManager = loadGaugesManager();
const hidden = (ga, ctx) => GaugesManager.isElementHidden(ga, ctx);

test('bound element follows the evaluated decision, whatever the static Hide flag says', () => {
    const ga = { id: 'el1', hide: true, visibility: { fn: 'public.fn' } };
    assert.equal(hidden(ga, { evaluated: true, visibility: { el1: true } }), false);
    assert.equal(hidden(ga, { evaluated: true, visibility: { el1: false } }), true);
    assert.equal(hidden(ga, { evaluated: true, visibility: {} }), true, 'missing decision stays hidden (fail closed)');
});

test('bound element without evaluation (SQLite) falls back to the static Hide flag', () => {
    assert.equal(hidden({ id: 'el1', hide: true, visibility: { fn: 'f' } }, { evaluated: false, visibility: {} }), true);
    assert.equal(hidden({ id: 'el1', hide: false, visibility: { fn: 'f' } }, { evaluated: false, visibility: {} }), false);
    assert.equal(hidden({ id: 'el1', hide: false, visibility: { fn: 'f' } }, undefined), false);
});

test('unbound elements are untouched by the decision map', () => {
    assert.equal(hidden({ id: 'el1', hide: true }, { evaluated: true, visibility: { el1: true } }), true);
    assert.equal(hidden({ id: 'el1', hide: false }, { evaluated: true, visibility: { el1: false } }), false);
    assert.equal(hidden({ id: 'el1' }, undefined), false);
});

test('panel-scoped ids resolve through the prefix to the designed element', () => {
    const ga = { id: 'pnl_el1', visibility: { fn: 'f' } };
    assert.equal(hidden(ga, { evaluated: true, visibility: { el1: true }, prefix: 'pnl_' }), false);
    assert.equal(hidden(ga, { evaluated: true, visibility: { el1: false }, prefix: 'pnl_' }), true);
});

test('repeater clones resolve through their template element id', () => {
    const ga = { id: 'tpl_42', visibility: { fn: 'f' } };
    assert.equal(hidden(ga, { evaluated: true, visibility: { tpl: true }, templateId: 'tpl' }), false);
    assert.equal(hidden(ga, { evaluated: true, visibility: { tpl: false }, templateId: 'tpl' }), true);
    assert.equal(hidden(ga, { evaluated: true, visibility: {}, templateId: 'tpl' }), true);
});

test('only an element the function decided to hide is removed (static Hide only hides)', () => {
    const removed = (ga, ctx) => GaugesManager.isRemovedByVisibility(ga, ctx);
    const bound = { id: 'el1', visibility: { fn: 'f' } };
    assert.equal(removed(bound, { evaluated: true, visibility: { el1: false } }), true);
    assert.equal(removed(bound, { evaluated: true, visibility: {} }), true, 'fail closed');
    assert.equal(removed(bound, { evaluated: true, visibility: { el1: true } }), false);
    assert.equal(removed({ id: 'el1', hide: true, visibility: { fn: 'f' } }, { evaluated: false, visibility: {} }), false, 'SQLite without evaluator: static Hide');
    assert.equal(removed({ id: 'el1', hide: true }, { evaluated: true, visibility: {} }), false, 'unbound static Hide');
    assert.equal(removed(bound, undefined), false);
});
