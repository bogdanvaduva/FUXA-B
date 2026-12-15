// The device list keeps the live values apart from the project's tags: written into the Tag objects they were
// saved with the project and shown again after a restart (old value, old timestamp) as if they were live.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

function load(relative) {
    const filename = path.join(__dirname, '../src/app', relative);
    const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
    });
    assert.equal(diagnostics.length, 0);
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: () => ({}) }, { filename });
    return exports;
}

const { tagSortValue } = load('_helpers/tag-live-value.ts');
const component = fs.readFileSync(path.join(__dirname, '../src/app/device/device-list/device-list.component.ts'), 'utf8');
const template = fs.readFileSync(path.join(__dirname, '../src/app/device/device-list/device-list.component.html'), 'utf8');

test('the device list does not write live values into the project tags', () => {
    assert.doesNotMatch(component, /tagsMap\[id\]\.(value|timestamp|quality|error)\s*=/);
    assert.match(component, /this\.liveValues\[id\] = \{ value: signal\.value, timestamp: signal\.timestamp, quality: signal\.quality, error: signal\.error \}/);
});

test('the value, timestamp, quality and warning cells show the live values only', () => {
    assert.doesNotMatch(template, /element\.(value|timestamp|quality|error)\b/);
    for (const field of ['value', 'timestamp', 'quality', 'error']) {
        assert.match(template, new RegExp(`liveValues\\[element\\.id\\]\\?\\.${field}`));
    }
});

test('the live columns sort by the live values, the others by the tag', () => {
    const live = { t1: { value: 1.64, timestamp: 2000, quality: 'good', error: null } };
    const tag = { id: 't1', name: 'PR', value: 1.23, timestamp: 1000 };
    assert.equal(tagSortValue(tag, 'value', live), 1.64);
    assert.equal(tagSortValue(tag, 'timestamp', live), 2000);
    assert.equal(tagSortValue(tag, 'quality', live), 'good');
    assert.equal(tagSortValue(tag, 'warning', live), '');
    assert.equal(tagSortValue(tag, 'name', live), 'PR');
    assert.equal(tagSortValue({ id: 't2', value: 5 }, 'value', live), '');
});

test('the sort uses the live values', () => {
    assert.match(component, /sortingDataAccessor = \(tag: any, column: string\) => tagSortValue\(tag, column, this\.liveValues\)/);
});
