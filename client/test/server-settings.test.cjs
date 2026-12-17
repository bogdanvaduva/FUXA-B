// Server, Availability and Single sign-on tabs of the Settings dialog (docs/specs/023-server-settings-editor
// TASK-003): the form mapping, the checks before sending (same ranges and keys as the server) and the tab wiring.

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

const helper = load('_helpers/server-settings.ts');
// objects made in the vm context have its prototypes: compare plain copies
const plain = value => JSON.parse(JSON.stringify(value));
const server = require('../../server/runtime/server-settings.js');
const component = fs.readFileSync(path.join(__dirname, '../src/app/editor/app-settings/app-settings.component.ts'), 'utf8');
const template = fs.readFileSync(path.join(__dirname, '../src/app/editor/app-settings/app-settings.component.html'), 'utf8');
const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n/en.json'), 'utf8'));

const answer = server.sanitize(server.next(Object.assign({}, server.DEFAULTS, {
    oidc: Object.assign({}, server.DEFAULTS.oidc, { clientSecret: 'secret', groupsMapping: { 'CN=admins,OU=x': 'admin', ops: 2 } })
}), { serverSettings: { heartbeatIntervalSec: 5, allowedOrigins: ['http://localhost', 'http://192.168.*'], runtimeProjects: ['line-2'], ha: { enabled: true, node: 'a' } } }));

test('the ranges, levels, token methods and tab keys are those of the server', () => {
    assert.deepEqual(plain(helper.SERVER_RANGES), server.RANGES);
    assert.deepEqual(plain(helper.LOG_API_LEVELS), server.LOG_LEVELS);
    assert.deepEqual(plain(helper.SERVER_GROUPS), server.GROUPS);
    assert.deepEqual(plain(helper.OIDC_TOKEN_METHODS), ['client_secret_basic', 'client_secret_post']);
});

test('form and back: the same values per tab, lists one per line, the secret only when typed or cleared', () => {
    const form = helper.toServerForm(answer);
    assert.equal(form.allowedOrigins, 'http://localhost\nhttp://192.168.*');
    assert.equal(form.oidc.clientSecretSet, true);
    assert.equal(form.oidc.clientSecret, '');
    const serverBody = plain(helper.toServerBody(form, 'server'));
    assert.deepEqual(Object.keys(serverBody).sort(), [...server.GROUPS.server].sort());
    assert.equal(serverBody.heartbeatIntervalSec, 5);
    assert.deepEqual(serverBody.allowedOrigins, ['http://localhost', 'http://192.168.*']);
    assert.deepEqual(serverBody.plugins, server.DEFAULTS.plugins);
    assert.deepEqual(server.validate(serverBody, server.pick({})).errors, []);

    const availability = plain(helper.toServerBody(form, 'availability'));
    assert.deepEqual(availability, { ha: { enabled: true, node: 'a', leaseSeconds: 15 }, runtimeProjects: ['line-2'] });

    const sso = plain(helper.toServerBody(form, 'sso'));
    assert.deepEqual(Object.keys(sso), ['oidc']);
    assert.equal('clientSecret' in sso.oidc, false);
    assert.deepEqual(sso.oidc.groupsMapping, { 'CN=admins,OU=x': 'admin', ops: 2 });
    assert.deepEqual(server.validate(sso, server.pick({})).errors, []);
    form.oidc.clientSecret = 'typed';
    assert.equal(helper.toServerBody(form, 'sso').oidc.clientSecret, 'typed');
    form.oidc.clearClientSecret = true;
    const cleared = helper.toServerBody(form, 'sso').oidc;
    assert.equal(cleared.clearClientSecret, true);
    assert.equal('clientSecret' in cleared, false);
    // an empty answer gives a form the server accepts
    const empty = helper.toServerForm({});
    ['server', 'availability', 'sso'].forEach(group => {
        assert.deepEqual(server.validate(plain(helper.toServerBody(empty, group)), server.pick({})).errors, [], group);
    });
});

test('lines and the group mapping are parsed, with the last = as separator', () => {
    assert.deepEqual(plain(helper.parseLines(' a \n\n b, c ')), ['a', 'b', 'c']);
    const parsed = helper.parseMapping('CN=ops,OU=x = operator\nadmins = -1\nbroken line\n');
    assert.deepEqual(plain(parsed.mapping), { 'CN=ops,OU=x': 'operator', admins: -1 });
    assert.deepEqual(plain(parsed.errors), ['broken line']);
    assert.equal(helper.mappingText({ a: 'admin', b: 2 }), 'a = admin\nb = 2');
});

test('checkServerForm reports out-of-range values and missing single sign-on fields per tab', () => {
    const form = helper.toServerForm({});
    form.heartbeatIntervalSec = 0;
    form.apiRateLimitMax = '5';
    form.allowedOrigins = 'ftp://x';
    form.pluginsRegistry = 'npm.example.com';
    form.haLeaseSeconds = 1;
    form.oidc.enabled = true;
    form.oidc.clockTolerance = 999;
    form.oidc.groupsMapping = 'no separator';
    const fields = group => plain(helper.checkServerForm(form, group)).map(e => e.field).sort();
    assert.deepEqual(fields('server'), ['allowedOrigins', 'apiRateLimitMax', 'heartbeatIntervalSec', 'plugins.registry']);
    assert.deepEqual(fields('availability'), ['ha.leaseSeconds']);
    assert.deepEqual(fields('sso'), ['oidc.clientId', 'oidc.clientSecret', 'oidc.clockTolerance', 'oidc.groupsMapping', 'oidc.issuer', 'oidc.redirectUri']);
    assert.deepEqual(plain(helper.groupChanges(['heartbeatIntervalSec', 'ha.enabled', 'oidc', 'plugins.registry'], 'server')), ['heartbeatIntervalSec', 'plugins.registry']);
});

test('the tabs are wired: own Save per tab, the refresh-cookie fields, every key translated', () => {
    ["onServerSave('server')", "onServerSave('availability')", "onServerSave('sso')", 'settings.enableRefreshCookieAuth',
        'settings.refreshTokenExpiresIn', 'serverForm.oidc.clientSecret', 'onRuntimeProjectToggle'].forEach(text => {
        assert.ok(template.includes(text), text);
    });
    assert.ok(component.includes('this.loadServer();'));
    const keys = new Set();
    for (const match of template.matchAll(/'((?:dlg|msg)\.[a-z0-9-]+)'/g)) {
        keys.add(match[1]);
    }
    for (const match of component.matchAll(/'((?:dlg|msg)\.[a-z0-9-]+)'/g)) {
        keys.add(match[1]);
    }
    // a key ending in '-' is a prefix completed in the template (e.g. the scale roles)
    const missing = [...keys].filter(key => !key.endsWith('-') && !(key in en));
    assert.deepEqual(missing, []);
    assert.ok('msg.settings-oidc-conflict' in en);
});

test('spec 028: the limits of the charts fed by Repeater data on the Server tab', () => {
    const form = helper.toServerForm({});
    assert.equal(form.reportMaxRows, 10000);
    assert.equal(form.reportTimeoutSec, 15);
    const body = plain(helper.toServerBody(Object.assign(form, { reportMaxRows: ' 500 ', reportTimeoutSec: '30' }), 'server'));
    assert.equal(body.reportMaxRows, 500);
    assert.equal(body.reportTimeoutSec, 30);
    assert.deepEqual(plain(helper.checkServerForm(Object.assign(helper.toServerForm({}), { reportMaxRows: 50 }), 'server')).map(e => e.field), ['reportMaxRows']);
    assert.match(template, /serverForm\.reportMaxRows/);
    assert.match(template, /serverForm\.reportTimeoutSec/);
    ['dlg.app-settings-server-reports', 'dlg.app-settings-server-report-rows', 'dlg.app-settings-server-report-timeout']
        .forEach(key => assert.ok(en[key], key));
});
