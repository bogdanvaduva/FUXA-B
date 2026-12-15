'use strict';

// TASK-002 (docs/specs/023-server-settings-editor): /api/server-settings and the /api/settings guard

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const serverSettingsApi = require('../../api/server-settings');
const apiIndex = require('../../api');
const defaults = require('../../settings.default.js');

const VALID_OIDC = {
    enabled: true, issuer: 'https://idp.example.com/realms/fuxa', clientId: 'fuxa', clientSecret: 'oidc-secret',
    redirectUri: 'https://fuxa.example.com/api/auth/oidc/callback'
};

function request(server, method, route, body, permission) {
    return new Promise((resolve, reject) => {
        const headers = { 'Content-Type': 'application/json' };
        if (permission !== undefined) {
            headers['x-permission'] = JSON.stringify(permission);
        }
        const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path: route, headers }, res => {
            let text = '';
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => {
                let json = null;
                try { json = text ? JSON.parse(text) : null; } catch (err) { json = null; }
                resolve({ statusCode: res.statusCode, json, text });
            });
        });
        req.on('error', reject);
        req.end(body ? JSON.stringify(body) : undefined);
    });
}

function baseSettings(dir) {
    const settings = JSON.parse(JSON.stringify(defaults));
    delete settings.scale;
    return Object.assign(settings, {
        userSettingsFile: path.join(dir, 'mysettings.json'),
        storage: { type: 'postgres', project: 'main' },
        oidc: Object.assign({}, defaults.oidc, { clientSecret: 'in-use-secret' }),
        secureEnabled: true,
        enableRefreshCookieAuth: true
    });
}

function readFile(runtime) {
    return JSON.parse(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'));
}

describe('Server settings API (023 TASK-002)', () => {
    let dir, server, runtime, env, projects;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-server-settings-'));
        env = {};
        projects = [{ name: 'main' }, { name: 'line-2' }];
        runtime = { settings: baseSettings(dir), logger: { error() {}, info() {}, warn() {} } };
        serverSettingsApi.init(runtime, (req, res, next) => next(), req => JSON.parse(req.headers['x-permission'] || '0'), {
            env: env,
            listProjects: async () => {
                if (projects === 'fail') {
                    throw new Error('store down');
                }
                return projects;
            }
        });
        const app = express();
        app.use(serverSettingsApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('GET: next and running values without the secret, no changes, environment, projects (AC-4, AC-6)', async () => {
        env.FUXA_HA_NODE = 'node-a';
        const res = await request(server, 'GET', '/api/server-settings', null, -1);
        assert.equal(res.statusCode, 200);
        assert.ok(!res.text.includes('in-use-secret'));
        assert.equal(res.json.settings.oidc.clientSecretSet, true);
        assert.equal(res.json.running.heartbeatIntervalSec, defaults.heartbeatIntervalSec);
        assert.deepEqual(res.json.changes, []);
        assert.equal(res.json.restartRequired, false);
        assert.deepEqual(res.json.env, { FUXA_HA_NODE: 'node-a' });
        assert.deepEqual(res.json.projects, ['main', 'line-2']);
        assert.equal(res.json.openProject, 'main');
        assert.equal(res.json.storageType, 'postgres');
        assert.deepEqual(res.json.security, { secureEnabled: true, enableRefreshCookieAuth: true, userRole: false });
        projects = 'fail';
        const failed = await request(server, 'GET', '/api/server-settings', null, -1);
        assert.equal(failed.statusCode, 200);
        assert.deepEqual(failed.json.projects, []);
    });

    it('POST saves the keys of one tab in the section, keeps the rest of the file, the running settings unchanged (AC-1, AC-6)', async () => {
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify({ language: 'de', serverSettings: { ha: { enabled: true, node: 'a', leaseSeconds: 20 } } }));
        const res = await request(server, 'POST', '/api/server-settings', {
            heartbeatIntervalSec: 5, allowedOrigins: ['https://a.example.com'], plugins: { installTimeout: 60 }
        }, -1);
        assert.equal(res.statusCode, 200, res.text);
        const file = readFile(runtime);
        assert.equal(file.language, 'de');
        assert.deepEqual(file.serverSettings.ha, { enabled: true, node: 'a', leaseSeconds: 20 });
        assert.equal(file.serverSettings.heartbeatIntervalSec, 5);
        assert.deepEqual(file.serverSettings.allowedOrigins, ['https://a.example.com']);
        assert.deepEqual(file.serverSettings.plugins, Object.assign({}, defaults.plugins, { installTimeout: 60 }));
        assert.equal(runtime.settings.heartbeatIntervalSec, defaults.heartbeatIntervalSec);
        assert.equal(res.json.restartRequired, true);
        assert.deepEqual(res.json.changes, ['heartbeatIntervalSec', 'allowedOrigins', 'plugins.installTimeout', 'ha.enabled', 'ha.node', 'ha.leaseSeconds']);
        assert.equal(res.json.settings.heartbeatIntervalSec, 5);
    });

    it('POST of invalid values: 400 with the fields, the file unchanged (AC-2)', async () => {
        const before = JSON.stringify({ serverSettings: { heartbeatIntervalSec: 4 } });
        fs.writeFileSync(runtime.settings.userSettingsFile, before);
        const res = await request(server, 'POST', '/api/server-settings', { heartbeatIntervalSec: 99, ha: { leaseSeconds: 1 }, uiPort: 80 }, -1);
        assert.equal(res.statusCode, 400);
        assert.equal(res.json.error, 'invalid_settings');
        assert.deepEqual(res.json.errors.map(e => e.field).sort(), ['ha.leaseSeconds', 'heartbeatIntervalSec', 'uiPort']);
        assert.equal(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'), before);
    });

    it('single sign-on: an incomplete configuration is refused, a complete one saved, the secret kept or cleared (AC-4, AC-5)', async () => {
        const incomplete = await request(server, 'POST', '/api/server-settings', { oidc: { enabled: true, clientId: 'fuxa' } }, -1);
        assert.equal(incomplete.statusCode, 400);
        assert.ok(incomplete.json.errors.some(e => e.field === 'oidc.issuer'));
        assert.ok(!fs.existsSync(runtime.settings.userSettingsFile));

        // the secret in use is kept when the field is empty
        const saved = await request(server, 'POST', '/api/server-settings', { oidc: Object.assign({}, VALID_OIDC, { clientSecret: '' }) }, -1);
        assert.equal(saved.statusCode, 200, saved.text);
        assert.equal(readFile(runtime).serverSettings.oidc.clientSecret, 'in-use-secret');
        assert.ok(!saved.text.includes('in-use-secret'));
        assert.deepEqual(saved.json.changes, ['oidc']);

        const replaced = await request(server, 'POST', '/api/server-settings', { oidc: { clientSecret: 'new-secret' } }, -1);
        assert.equal(replaced.statusCode, 200);
        assert.equal(readFile(runtime).serverSettings.oidc.clientSecret, 'new-secret');
        assert.ok(!replaced.text.includes('new-secret'));

        // clearing the secret of an enabled configuration fails the start check; turned off, it is accepted
        const cleared = await request(server, 'POST', '/api/server-settings', { oidc: { clearClientSecret: true } }, -1);
        assert.equal(cleared.statusCode, 400);
        assert.ok(cleared.json.errors.some(e => e.field === 'oidc.clientSecret'));
        const off = await request(server, 'POST', '/api/server-settings', { oidc: { enabled: false, clearClientSecret: true } }, -1);
        assert.equal(off.statusCode, 200);
        assert.equal(readFile(runtime).serverSettings.oidc.clientSecret, '');
        assert.equal(off.json.settings.oidc.clientSecretSet, false);

        // with security off, single sign-on can't be turned on
        runtime.settings.secureEnabled = false;
        const insecure = await request(server, 'POST', '/api/server-settings', { oidc: VALID_OIDC }, -1);
        assert.equal(insecure.statusCode, 400);
        assert.ok(insecure.json.errors.every(e => e.field === 'oidc.enabled'));
    });

    it('non-administrators get 401 (AC-7)', async () => {
        assert.equal((await request(server, 'GET', '/api/server-settings', null, 2)).statusCode, 401);
        const res = await request(server, 'POST', '/api/server-settings', { heartbeatIntervalSec: 5 }, 2);
        assert.equal(res.statusCode, 401);
        assert.ok(!fs.existsSync(runtime.settings.userSettingsFile));
    });
});

describe('/api/settings and the server settings (023 TASK-002, AC-3, AC-5)', () => {
    let dir, server, runtime;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-settings-server-'));
        const settings = Object.assign(baseSettings(dir), { secureEnabled: false, enableRefreshCookieAuth: false, logApiLevel: 'none', daqstore: { type: 'SQlite' } });
        settings.scale = JSON.parse(JSON.stringify(defaults.scale));
        runtime = {
            project: {},
            settings: settings,
            users: { getUserCache: () => null, getUsers: () => Promise.resolve([]) },
            restart: () => Promise.resolve(true),
            logger: { error() {}, info() {}, warn() {} }
        };
        await apiIndex.init(null, runtime);
        server = await new Promise(resolve => { const s = apiIndex.apiApp.listen(0, '127.0.0.1', () => resolve(s)); });
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('the dialog OK keeps the saved section, writes no top-level copies, leaves the rate limits in memory', async () => {
        const section = { heartbeatIntervalSec: 3, ha: { enabled: true, node: '', leaseSeconds: 15 } };
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify({ serverSettings: section }));
        const res = await request(server, 'POST', '/api/settings', {
            language: 'en', secureEnabled: false, ha: { enabled: false }, oidc: { enabled: false }, allowedOrigins: ['*'],
            apiRateLimitMax: 1, nodeRedUnsafeModules: true, serverSettings: { heartbeatIntervalSec: 20 }
        });
        assert.equal(res.statusCode, 200, res.text);
        const file = readFile(runtime);
        assert.deepEqual(file.serverSettings, section);
        ['ha', 'oidc', 'allowedOrigins', 'apiRateLimitMax', 'nodeRedUnsafeModules'].forEach(key => assert.equal(file[key], undefined, key));
        assert.equal(file.language, 'en');
        assert.equal(runtime.settings.apiRateLimitMax, defaults.apiRateLimitMax);
        assert.equal(runtime.settings.nodeRedUnsafeModules, false);
    });

    it('the routes are mounted in api/index.js (security off: administrator)', async () => {
        const res = await request(server, 'GET', '/api/server-settings');
        assert.equal(res.statusCode, 200);
        assert.ok(!res.text.includes('in-use-secret'));
    });

    it('OK that turns security or the refresh cookie off under an enabled single sign-on is refused (ADR-003)', async () => {
        // the API runs with security off (every request is an administrator): the guard reads the body
        runtime.settings.enableRefreshCookieAuth = true;
        const before = JSON.stringify({ serverSettings: { oidc: Object.assign({}, defaults.oidc, VALID_OIDC) } });
        fs.writeFileSync(runtime.settings.userSettingsFile, before);
        const off = await request(server, 'POST', '/api/settings', { language: 'en', secureEnabled: false, enableRefreshCookieAuth: true });
        assert.equal(off.statusCode, 400);
        assert.equal(off.json.error, 'oidc_conflict');
        const cookieOff = await request(server, 'POST', '/api/settings', { language: 'en', secureEnabled: true, enableRefreshCookieAuth: false });
        assert.equal(cookieOff.statusCode, 400);
        assert.equal(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'), before);
        // single sign-on off: the same change is accepted
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify({ serverSettings: { oidc: { enabled: false } } }));
        const accepted = await request(server, 'POST', '/api/settings', { language: 'en', secureEnabled: false, enableRefreshCookieAuth: false });
        assert.equal(accepted.statusCode, 200, accepted.text);
    });
});
