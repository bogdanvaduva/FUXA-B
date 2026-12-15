// Scaling tab of the Settings dialog (docs/specs/022-scaling-settings-editor TASK-003): the form mapping,
// the checks before sending (same ranges and fields as the server) and the tab wiring.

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

const helper = load('_helpers/scale-settings.ts');
// objects made in the vm context have its prototypes: compare plain copies
const plain = value => JSON.parse(JSON.stringify(value));
const server = require('../../server/runtime/scale/settings.js');
const component = fs.readFileSync(path.join(__dirname, '../src/app/editor/app-settings/app-settings.component.ts'), 'utf8');
const template = fs.readFileSync(path.join(__dirname, '../src/app/editor/app-settings/app-settings.component.html'), 'utf8');
const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n/en.json'), 'utf8'));

const answer = {
    scale: {
        enabled: true, role: 'front', node: 'front-1',
        redis: { url: 'redis://10.0.0.5:6379', sentinels: null, name: 'mymaster', tls: false, prefix: 'plant', passwordSet: true, sentinelPasswordSet: false },
        heartbeatMs: 2000, commandTimeoutMs: 5000, shardLeaseSeconds: 15, rebalanceMinIntervalSec: 60,
        streamMaxLen: { values: 100000, events: 10000, commands: 10000 }
    },
    liveValues: { windowMs: 100 },
    daqQueue: { maxSamples: 100000, flushMs: 500, batchSize: 5000 }
};

test('the ranges are those of the server', () => {
    assert.deepEqual(plain(helper.SCALE_RANGES), server.RANGES);
    assert.deepEqual(plain(helper.SCALE_ROLES).sort(), [...server.ROLES].sort());
});

test('form and back: same values, the password only when typed or cleared', () => {
    const form = helper.toScaleForm(answer);
    assert.equal(form.passwordSet, true);
    assert.equal(form.password, '');
    assert.equal(form.redisMode, 'url');
    const body = helper.toScaleBody(form);
    assert.deepEqual(plain(body.liveValues), answer.liveValues);
    assert.deepEqual(plain(body.daqQueue), answer.daqQueue);
    assert.equal(body.scale.role, 'front');
    assert.equal(body.scale.node, 'front-1');
    assert.equal(body.scale.redis.url, 'redis://10.0.0.5:6379');
    assert.equal('password' in body.scale.redis, false);
    assert.equal('clearPassword' in body.scale.redis, false);
    assert.deepEqual(plain(body.scale.streamMaxLen), answer.scale.streamMaxLen);
    form.password = 'new';
    assert.equal(helper.toRedisBody(form).password, 'new');
    form.password = '';
    form.clearPassword = true;
    assert.equal(helper.toRedisBody(form).clearPassword, true);
    // what the form sends passes the server's checks
    assert.deepEqual(server.validate(helper.toScaleBody(helper.toScaleForm(answer))).errors, []);
    assert.deepEqual(server.validate(helper.toScaleBody(helper.toScaleForm({}))).errors, []);
});

test('Sentinels written as host:port text', () => {
    const parsed = helper.parseSentinels('10.0.0.1:26379, 10.0.0.2:26379\nbad, h:0');
    assert.deepEqual(plain(parsed.list), [{ host: '10.0.0.1', port: 26379 }, { host: '10.0.0.2', port: 26379 }]);
    assert.deepEqual(plain(parsed.errors), ['bad', 'h:0']);
    const form = helper.toScaleForm({ scale: { redis: { sentinels: [{ host: 's1', port: 26379 }], name: 'm1' } } });
    assert.equal(form.redisMode, 'sentinel');
    assert.equal(form.sentinels, 's1:26379');
    const redis = helper.toRedisBody(form);
    assert.equal(redis.url, '');
    assert.equal(redis.name, 'm1');
    assert.deepEqual(server.validate({ scale: { redis: plain(redis) } }).errors, []);
});

test('the checks report the fields the server reports', () => {
    const form = helper.toScaleForm(answer);
    Object.assign(form, { url: 'http://h', prefix: 'a b', heartbeatMs: '10', windowMs: 9000, batchSize: '', node: 'x'.repeat(129) });
    const fields = plain(helper.checkScaleForm(form).map(e => e.field)).sort();
    assert.deepEqual(fields, ['daqQueue.batchSize', 'liveValues.windowMs', 'scale.heartbeatMs', 'scale.node', 'scale.redis.prefix', 'scale.redis.url']);
    const lease = helper.toScaleForm(answer);
    Object.assign(lease, { shardLeaseSeconds: 5, heartbeatMs: 2000 });
    assert.deepEqual(plain(helper.checkScaleForm(lease).map(e => e.field)), ['scale.shardLeaseSeconds']);
    assert.deepEqual(server.validate(helper.toScaleBody(lease)).errors.map(e => e.field), ['scale.shardLeaseSeconds']);
    const pw = helper.toScaleForm(answer);
    pw.url = 'redis://:secret@h:6379';
    assert.match(helper.checkScaleForm(pw, true)[0].message, /password field/);
    const sentinel = helper.toScaleForm(answer);
    Object.assign(sentinel, { redisMode: 'sentinel', sentinels: '', name: '' });
    assert.deepEqual(plain(helper.checkScaleForm(sentinel, true).map(e => e.field)), ['scale.redis.sentinels', 'scale.redis.name']);
});

test('the tab has its own Save and Test, OK does not send it, every text exists in en.json', () => {
    assert.match(template, /\(click\)="onScaleSave\(\)"/);
    assert.match(template, /\(click\)="onScaleTestRedis\(\)"/);
    const onOk = component.slice(component.indexOf('onOkClick()'), component.indexOf('onLanguageChange('));
    assert.doesNotMatch(onOk, /scale/i);
    const keys = new Set();
    for (const match of (template + component).matchAll(/'((?:dlg|msg)\.(?:app-settings-scale|scale-)[a-z0-9-]*)'/g)) {
        keys.add(match[1]);
    }
    for (const match of component.matchAll(/label: '([^']+)'/g)) {
        keys.add(match[1]);
    }
    assert.ok(keys.size > 20);
    for (const key of keys) {
        if (key.endsWith('-role-')) {
            ['both', 'front', 'worker'].forEach(role => assert.ok(en[key + role], key + role));
        } else {
            assert.ok(en[key], key);
        }
    }
});
