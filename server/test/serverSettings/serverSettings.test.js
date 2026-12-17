'use strict';

// TASK-001 (docs/specs/023-server-settings-editor): runtime/server-settings.js

const assert = require('node:assert/strict');
const ss = require('../../runtime/server-settings');
const defaults = require('../../settings.default.js');

const VALID_OIDC = {
    enabled: true, issuer: 'https://idp.example.com/realms/fuxa', clientId: 'fuxa', clientSecret: 'oidc-secret',
    redirectUri: 'https://fuxa.example.com/api/auth/oidc/callback'
};
const SECURE = { secureEnabled: true, enableRefreshCookieAuth: true, userRole: false };

describe('Server settings module (023 TASK-001)', () => {

    it('fromUser reads only the serverSettings section, objects merged over settings.js', () => {
        const settings = JSON.parse(JSON.stringify(defaults));
        const mysettings = {
            oidc: { enabled: true, issuer: 'stale' },           // top-level copy of an older editor
            ha: { enabled: true },
            allowedOrigins: ['http://stale'],
            serverSettings: { ha: { enabled: true, leaseSeconds: 20 }, heartbeatIntervalSec: 5, allowedOrigins: ['https://a.example.com'] }
        };
        ss.fromUser(settings, mysettings);
        assert.deepEqual(settings.ha, { enabled: true, node: '', leaseSeconds: 20 });
        assert.equal(settings.heartbeatIntervalSec, 5);
        assert.deepEqual(settings.allowedOrigins, ['https://a.example.com']);
        assert.deepEqual(settings.oidc, defaults.oidc);
        // no section: nothing changes
        const other = JSON.parse(JSON.stringify(defaults));
        ss.fromUser(other, { ha: { enabled: true }, oidc: { enabled: true } });
        assert.deepEqual(other, JSON.parse(JSON.stringify(defaults)));
    });

    it('the section is read by main.js after the scaling settings', () => {
        const text = require('fs').readFileSync(require('path').join(__dirname, '../../main.js'), 'utf8');
        const scale = text.indexOf("require('./runtime/scale/settings').fromUser(settings, mysettings)");
        const server = text.indexOf("require('./runtime/server-settings').fromUser(settings, mysettings)");
        const oidcCheck = text.indexOf("require('./api/auth/oidc/config').validate(settings)");
        assert.ok(scale > 0 && server > scale && oidcCheck > server);
    });

    it('pick fills the missing keys and fields from the defaults (as settings.default.js)', () => {
        const picked = ss.pick({ ha: { enabled: true } });
        assert.deepEqual(picked.ha, { enabled: true, node: '', leaseSeconds: 15 });
        assert.equal(picked.heartbeatIntervalSec, defaults.heartbeatIntervalSec);
        assert.deepEqual(picked.allowedOrigins, ['*']);
        Object.keys(defaults.oidc).forEach(key => assert.ok(key in ss.DEFAULTS.oidc, key));
        assert.deepEqual(ss.DEFAULTS.plugins, defaults.plugins);
        assert.deepEqual(ss.DEFAULTS.ha, defaults.ha);
        assert.equal(ss.DEFAULTS.logApiLevel, defaults.logApiLevel);
        assert.equal(ss.DEFAULTS.apiRateLimitMax, defaults.apiRateLimitMax);
    });

    it('validate accepts every valid value, numbers as text, and trims', () => {
        const { value, errors } = ss.validate({
            logApiLevel: 'combined', heartbeatIntervalSec: '5', allowedOrigins: [' https://a.example.com ', 'http://192.168.*', '*', 'https://a.example.com'],
            apiRateLimitWindowMs: 60000, apiRateLimitMax: 500, authRateLimitWindowMs: 60000, authRateLimitMax: 20,
            daqEnabled: false, daqTokenizer: 0, deviceStaleReadWatchdog: true, webcamSnapShotsCleanup: true, webcamSnapShotsRetain: 30,
            plugins: { registry: 'https://npm.example.com/' }, nodeRedUnsafeModules: false,
            ha: { enabled: true, node: ' a ' }, runtimeProjects: ['line-2', 'line-2', 'utilities'],
            oidc: { displayName: 'Company', groupsMapping: { 'fuxa-admins': 'admin', ops: 2 }, defaultRole: 'viewer', clockTolerance: '30' }
        }, ss.pick(defaults));
        assert.deepEqual(errors, []);
        assert.equal(value.heartbeatIntervalSec, 5);
        assert.deepEqual(value.allowedOrigins, ['https://a.example.com', 'http://192.168.*', '*']);
        assert.deepEqual(value.plugins, Object.assign({}, defaults.plugins, { registry: 'https://npm.example.com/' }));
        assert.deepEqual(value.ha, { enabled: true, node: 'a', leaseSeconds: 15 });
        assert.deepEqual(value.runtimeProjects, ['line-2', 'utilities']);
        assert.deepEqual(value.oidc, { displayName: 'Company', groupsMapping: { 'fuxa-admins': 'admin', ops: 2 }, defaultRole: 'viewer', clockTolerance: 30 });
    });

    it('validate reports each invalid value on its field and keeps the valid ones', () => {
        const bad = {
            logApiLevel: 'verbose', heartbeatIntervalSec: 0, allowedOrigins: ['ftp://x', 'http://a b'],
            apiRateLimitWindowMs: 10, apiRateLimitMax: 1, authRateLimitWindowMs: 'x', authRateLimitMax: 1.5,
            daqEnabled: 'yes', daqTokenizer: 9000, deviceStaleReadWatchdog: 1, webcamSnapShotsCleanup: null, webcamSnapShotsRetain: 0,
            plugins: { autoInstall: 'no', installTimeout: 5, registry: 'npm.example.com', offlineDir: 'a\u0001' }, nodeRedUnsafeModules: 'true',
            ha: { enabled: 1, node: 'x'.repeat(129), leaseSeconds: 2 }, runtimeProjects: ['', 'ok'],
            oidc: { enabled: 'on', tokenEndpointAuthMethod: 'private_key_jwt', clockTolerance: 301, groupsMapping: [], displayName: 'x'.repeat(65), nope: 1 },
            other: 1
        };
        const { value, errors } = ss.validate(bad, ss.pick(defaults));
        const fields = errors.map(e => e.field);
        ['logApiLevel', 'heartbeatIntervalSec', 'allowedOrigins', 'apiRateLimitWindowMs', 'apiRateLimitMax', 'authRateLimitWindowMs',
            'authRateLimitMax', 'daqEnabled', 'daqTokenizer', 'deviceStaleReadWatchdog', 'webcamSnapShotsCleanup', 'webcamSnapShotsRetain',
            'plugins.autoInstall', 'plugins.installTimeout', 'plugins.registry', 'plugins.offlineDir', 'nodeRedUnsafeModules',
            'ha.enabled', 'ha.node', 'ha.leaseSeconds', 'runtimeProjects', 'oidc.enabled', 'oidc.tokenEndpointAuthMethod',
            'oidc.clockTolerance', 'oidc.groupsMapping', 'oidc.displayName', 'oidc.nope', 'other'].forEach(field => {
            assert.ok(fields.includes(field), `no error for ${field}: ${JSON.stringify(errors)}`);
        });
        assert.equal(errors.filter(e => e.field === 'allowedOrigins').length, 2);
        assert.deepEqual(value.runtimeProjects, ['ok']);
        assert.ok(!('heartbeatIntervalSec' in value));
        assert.deepEqual(ss.validate({ allowedOrigins: new Array(101).fill('*') }).errors.map(e => e.field), ['allowedOrigins']);
    });

    it('spec 028: the limits of the charts fed by Repeater data, with their defaults and ranges', () => {
        assert.equal(ss.pick({}).reportMaxRows, 10000);
        assert.equal(ss.pick({}).reportTimeoutSec, 15);
        assert.equal(defaults.reportMaxRows, 10000);
        assert.equal(defaults.reportTimeoutSec, 15);
        assert.ok(ss.GROUPS.server.includes('reportMaxRows') && ss.GROUPS.server.includes('reportTimeoutSec'));
        const ok = ss.validate({ reportMaxRows: '500', reportTimeoutSec: 30 }, ss.pick(defaults));
        assert.deepEqual(ok.errors, []);
        assert.equal(ok.value.reportMaxRows, 500);
        assert.equal(ok.value.reportTimeoutSec, 30);
        const bad = ss.validate({ reportMaxRows: 50, reportTimeoutSec: 0 }, ss.pick(defaults));
        assert.deepEqual(bad.errors.map(e => e.field).sort(), ['reportMaxRows', 'reportTimeoutSec']);
        const settings = ss.fromUser({ reportMaxRows: 10000 }, { serverSettings: { reportMaxRows: 2000 } });
        assert.equal(settings.reportMaxRows, 2000);
    });

    it('mergeSecrets keeps the client secret when empty, replaces or clears it', () => {
        const current = Object.assign({}, ss.DEFAULTS.oidc, { clientSecret: 'saved', groupsMapping: { a: 'admin' } });
        assert.equal(ss.mergeSecrets({ clientSecret: '' }, current).clientSecret, 'saved');
        assert.equal(ss.mergeSecrets({}, current).clientSecret, 'saved');
        assert.equal(ss.mergeSecrets({ clientSecret: 'new' }, current).clientSecret, 'new');
        const cleared = ss.mergeSecrets({ clearClientSecret: true }, current);
        assert.equal(cleared.clientSecret, '');
        assert.ok(!('clearClientSecret' in cleared));
        // the mapping is replaced, not merged (a removed line is removed)
        assert.deepEqual(ss.mergeSecrets({ groupsMapping: { b: 'viewer' } }, current).groupsMapping, { b: 'viewer' });
    });

    it('oidcErrors: the start check, mapped to the fields', () => {
        assert.deepEqual(ss.oidcErrors(Object.assign({}, ss.DEFAULTS.oidc, { enabled: false }), {}), []);
        const ok = Object.assign({}, ss.DEFAULTS.oidc, VALID_OIDC);
        assert.deepEqual(ss.oidcErrors(ok, SECURE), []);
        const noIssuer = Object.assign({}, ok, { issuer: '', clientSecret: '' });
        const fields = ss.oidcErrors(noIssuer, SECURE).map(e => e.field);
        assert.ok(fields.includes('oidc.issuer') && fields.includes('oidc.clientSecret'), JSON.stringify(fields));
        const insecure = ss.oidcErrors(ok, { secureEnabled: false, enableRefreshCookieAuth: false });
        assert.equal(insecure.length, 2);
        assert.ok(insecure.every(e => e.field === 'oidc.enabled'));
        // groups mode: the default group must be a FUXA group
        assert.ok(ss.oidcErrors(Object.assign({}, ok, { defaultRole: 'nobody' }), SECURE).some(e => e.field === 'oidc.defaultRole'));
        assert.deepEqual(ss.oidcErrors(Object.assign({}, ok, { defaultRole: 'nobody' }), Object.assign({}, SECURE, { userRole: true })), []);
    });

    it('sanitize hides the client secret; changes lists the paths waiting for a restart', () => {
        const inUse = Object.assign({}, defaults, { oidc: Object.assign({}, defaults.oidc, { clientSecret: 'in-use-secret' }) });
        const nextSettings = ss.next(inUse, { serverSettings: { heartbeatIntervalSec: 3, ha: { enabled: true }, oidc: { clientSecret: 'other-secret' } } });
        assert.deepEqual(ss.changes(inUse, nextSettings), ['heartbeatIntervalSec', 'ha.enabled', 'oidc']);
        assert.deepEqual(ss.changes(inUse, ss.next(inUse, {})), []);
        const copy = ss.sanitize(nextSettings);
        assert.equal(copy.oidc.clientSecretSet, true);
        assert.ok(!JSON.stringify(copy).includes('secret"') && !JSON.stringify(copy).includes('other-secret'));
        assert.equal(nextSettings.oidc.clientSecret, 'other-secret');
    });
});
