// TASK-003 (docs/specs/021-horizontal-scaling): the client reads single-device and batched
// 'device-values' messages alike, and asks the server for batches (vb=1)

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

const loaded = load('_helpers/device-values-message.ts');
// results copied into this realm (the vm context has its own Array prototype)
const deviceValuesOf = (message) => JSON.parse(JSON.stringify(loaded.deviceValuesOf(message)));
const DEVICE_VALUES_BATCH_QUERY = loaded.DEVICE_VALUES_BATCH_QUERY;
const v = (id, value) => ({ id, value, timestamp: 1, quality: 'good' });

test('a single-device message gives its values', () => {
    assert.deepEqual(deviceValuesOf({ id: 'd1', values: [v('t1', 1), v('t2', 2)] }).map(x => x.id), ['t1', 't2']);
});

test('a batch gives the values of every device in order', () => {
    const message = { batch: [{ id: 'd1', values: [v('t1', 1)] }, { id: 'd2', values: [v('t2', 2), v('t3', 3)] }] };
    assert.deepEqual(deviceValuesOf(message).map(x => [x.id, x.value]), [['t1', 1], ['t2', 2], ['t3', 3]]);
});

test('malformed messages give no values', () => {
    for (const message of [null, undefined, {}, { values: 'x' }, { batch: [null, { id: 'd' }] }]) {
        assert.deepEqual(deviceValuesOf(message), []);
    }
});

test('the socket handshake asks for batches and the handler reads both shapes', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/app/_services/hmi.service.ts'), 'utf8');
    assert.equal(DEVICE_VALUES_BATCH_QUERY, 'vb');
    assert.match(source, /query\[DEVICE_VALUES_BATCH_QUERY\] = '1'/);
    assert.match(source, /const values = deviceValuesOf\(message\)/);
});
