'use strict';

// TASK-002 (docs/specs/022-scaling-settings-editor): /api/scale/settings, /api/scale/test-redis and the
// /api/settings guard

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const scaleApi = require('../../api/scale');
const apiIndex = require('../../api');
const defaults = require('../../settings.default.js');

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
    return {
        userSettingsFile: path.join(dir, 'mysettings.json'),
        storage: { type: 'postgres' },
        scale: JSON.parse(JSON.stringify(defaults.scale)),
        liveValues: { windowMs: 100 },
        daqQueue: { maxSamples: 100000, flushMs: 500, batchSize: 5000 }
    };
}

describe('Scaling settings API (022 TASK-002)', () => {
    let dir, server, runtime, pings, pingResult, env, logs;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-scale-settings-'));
        pings = [];
        pingResult = null;
        env = {};
        logs = [];
        runtime = {
            settings: baseSettings(dir),
            scale: null,
            logger: { error: m => logs.push(m), info: m => logs.push(m), warn: m => logs.push(m) }
        };
        scaleApi.init(runtime, (req, res, next) => next(), req => JSON.parse(req.headers['x-permission'] || '0'), {
            env: env,
            pingTimeoutMs: 200,
            ping: async (redis) => {
                pings.push(redis);
                if (pingResult === 'hang') {
                    return new Promise(() => {});
                }
                if (pingResult) {
                    throw new Error(pingResult);
                }
            }
        });
        const app = express();
        app.use(scaleApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function saved() {
        return JSON.parse(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'));
    }

    it('AC-1/AC-5: saves valid settings in mysettings.json, keeps the other keys, a role change needs a restart', async () => {
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify({ language: 'de', storage: { type: 'postgres' } }));
        const res = await request(server, 'POST', '/api/scale/settings', {
            scale: { enabled: true, role: 'front', node: 'front-1', redis: { url: 'redis://10.0.0.5:6379', password: 'pw', prefix: 'plant' }, streamMaxLen: { values: 50000 } },
            daqQueue: { batchSize: 1000 }
        }, -1);
        assert.equal(res.statusCode, 200, res.text);
        const file = saved();
        assert.equal(file.language, 'de');
        assert.deepEqual(file.storage, { type: 'postgres' });
        assert.equal(file.scale.enabled, true);
        assert.equal(file.scale.role, 'front');
        assert.equal(file.scale.node, 'front-1');
        assert.equal(file.scale.redis.url, 'redis://10.0.0.5:6379');
        assert.equal(file.scale.redis.password, 'pw');
        assert.equal(file.scale.redis.prefix, 'plant');
        assert.equal(file.scale.heartbeatMs, 2000);
        assert.deepEqual(file.scale.streamMaxLen, { values: 50000, events: 10000, commands: 10000 });
        assert.deepEqual(file.daqQueue, { maxSamples: 100000, flushMs: 500, batchSize: 1000 });
        assert.equal(res.json.restartRequired, true);
        assert.ok(res.json.changes.includes('scale.role'));
        assert.ok(res.json.changes.includes('daqQueue.batchSize'));
        assert.equal(res.json.next.role, 'front');
        assert.equal(res.json.next.node, 'front-1');
        assert.equal(runtime.settings.scale.role, 'both', 'the settings in use wait for the restart');
        assert.ok(!res.text.includes('"pw"'));
        assert.equal(res.json.settings.scale.redis.passwordSet, true);
    });

    it('AC-5: the live-value window applies at once and needs no restart', async () => {
        const res = await request(server, 'POST', '/api/scale/settings', { liveValues: { windowMs: 250 } }, -1);
        assert.equal(res.statusCode, 200, res.text);
        assert.equal(runtime.settings.liveValues.windowMs, 250);
        assert.equal(saved().liveValues.windowMs, 250);
        assert.equal(res.json.restartRequired, false);
        assert.deepEqual(res.json.changes, []);
    });

    it('AC-2: refuses invalid values with one error per field and leaves the file unchanged', async () => {
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify({ language: 'de' }));
        const before = fs.readFileSync(runtime.settings.userSettingsFile, 'utf8');
        const res = await request(server, 'POST', '/api/scale/settings', {
            scale: { role: 'x', heartbeatMs: 10, shardLeaseSeconds: 2, redis: { url: 'http://h', prefix: 'a b' } }
        }, -1);
        assert.equal(res.statusCode, 400);
        assert.equal(res.json.error, 'invalid_settings');
        const fields = res.json.errors.map(e => e.field).sort();
        assert.deepEqual(fields, ['scale.heartbeatMs', 'scale.redis.prefix', 'scale.redis.url', 'scale.role', 'scale.shardLeaseSeconds']);
        assert.equal(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'), before);
    });

    it('AC-3: GET never contains the password; an empty password keeps it, clear removes it', async () => {
        await request(server, 'POST', '/api/scale/settings', { scale: { redis: { url: 'redis://h:6379', password: 'secret-1' } } }, -1);
        let res = await request(server, 'GET', '/api/scale/settings', null, -1);
        assert.equal(res.statusCode, 200);
        assert.ok(!res.text.includes('secret-1'));
        assert.equal(res.json.settings.scale.redis.passwordSet, true);
        await request(server, 'POST', '/api/scale/settings', { scale: { redis: { url: 'redis://h2:6379', password: '' } } }, -1);
        assert.equal(saved().scale.redis.password, 'secret-1');
        assert.equal(saved().scale.redis.url, 'redis://h2:6379');
        res = await request(server, 'POST', '/api/scale/settings', { scale: { redis: { clearPassword: true } } }, -1);
        assert.equal(saved().scale.redis.password, '');
        assert.equal(saved().scale.redis.clearPassword, undefined);
        assert.equal(res.json.settings.scale.redis.passwordSet, false);
    });

    it('AC-4/FR-5: shows the environment overrides, the state in use and the storage type', async () => {
        env.FUXA_ROLE = 'worker';
        env.FUXA_NODE = 'n1';
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify({ scale: { enabled: true, role: 'front', node: 'saved-name' } }));
        runtime.scale = { status: () => ({ enabled: false, role: 'both', node: 'host:1881', state: 'off', reason: null }) };
        const res = await request(server, 'GET', '/api/scale/settings', null, -1);
        assert.deepEqual(res.json.env, { FUXA_ROLE: 'worker', FUXA_NODE: 'n1' });
        assert.equal(res.json.settings.scale.role, 'front');
        assert.equal(res.json.settings.scale.node, 'saved-name');
        assert.deepEqual(res.json.next, { enabled: true, role: 'worker', node: 'n1' });
        assert.equal(res.json.running.state, 'off');
        assert.equal(res.json.storageType, 'postgres');
        assert.equal(res.json.restartRequired, true);
    });

    it('AC-6: tests Redis with the saved password when the field is empty, nothing saved', async () => {
        await request(server, 'POST', '/api/scale/settings', { scale: { redis: { url: 'redis://h:6379', password: 'saved-pw' } } }, -1);
        const before = fs.readFileSync(runtime.settings.userSettingsFile, 'utf8');
        let res = await request(server, 'POST', '/api/scale/test-redis', { redis: { url: 'redis://other:6379', password: '' } }, -1);
        assert.equal(res.statusCode, 200, res.text);
        assert.equal(res.json.ok, true);
        assert.equal(typeof res.json.ms, 'number');
        assert.equal(pings[0].url, 'redis://other:6379');
        assert.equal(pings[0].password, 'saved-pw');
        pingResult = 'connect ECONNREFUSED saved-pw';
        res = await request(server, 'POST', '/api/scale/test-redis', { redis: { url: 'redis://other:6379' } }, -1);
        assert.equal(res.statusCode, 502);
        assert.equal(res.json.error, 'redis_unreachable');
        assert.match(res.json.message, /redis:\/\/other:6379: connect ECONNREFUSED \*\*\*/);
        assert.ok(!res.text.includes('saved-pw'));
        pingResult = 'hang';
        res = await request(server, 'POST', '/api/scale/test-redis', { redis: { url: 'redis://other:6379' } }, -1);
        assert.equal(res.statusCode, 502);
        assert.match(res.json.message, /no answer within/);
        res = await request(server, 'POST', '/api/scale/test-redis', { redis: { url: 'ftp://x' } }, -1);
        assert.equal(res.statusCode, 400);
        assert.equal(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'), before);
    });

    it('AC-7: every route answers 401 to a user who is not an administrator', async () => {
        assert.equal((await request(server, 'GET', '/api/scale/settings', null, 4)).statusCode, 401);
        assert.equal((await request(server, 'POST', '/api/scale/settings', { liveValues: { windowMs: 1 } }, 4)).statusCode, 401);
        assert.equal((await request(server, 'POST', '/api/scale/test-redis', { redis: { url: 'redis://h' } }, 4)).statusCode, 401);
        assert.equal(fs.existsSync(runtime.settings.userSettingsFile), false);
        assert.equal(pings.length, 0);
    });
});

describe('Test Redis against a real Redis (022 TASK-002, AC-6, FUXA_TEST_REDIS)', function () {
    const url = process.env.FUXA_TEST_REDIS;
    let dir, server;
    this.timeout(20000);

    before(async function () {
        if (!url) {
            return this.skip();
        }
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-scale-redis-'));
        const runtime = { settings: baseSettings(dir), logger: { error() {}, info() {}, warn() {} } };
        scaleApi.init(runtime, (req, res, next) => next(), () => -1);
        const app = express();
        app.use(scaleApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    after(async () => {
        if (server) {
            await new Promise(resolve => server.close(resolve));
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('answers ok for the test Redis and the error for a closed port', async () => {
        let res = await request(server, 'POST', '/api/scale/test-redis', { redis: { url } }, -1);
        assert.equal(res.statusCode, 200, res.text);
        assert.equal(res.json.ok, true);
        res = await request(server, 'POST', '/api/scale/test-redis', { redis: { url: 'redis://127.0.0.1:1' } }, -1);
        assert.equal(res.statusCode, 502);
        assert.match(res.json.message, /^redis:\/\/127\.0\.0\.1:1: .*ECONNREFUSED/);
    });
});

describe('/api/settings and the scaling settings (022 TASK-002, AC-3, AC-8)', () => {
    let dir, server, runtime;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-settings-scale-'));
        runtime = {
            project: {},
            settings: Object.assign(baseSettings(dir), { secureEnabled: false, logApiLevel: 'none', daqstore: { type: 'SQlite' } }),
            users: { getUserCache: () => null, getUsers: () => Promise.resolve([]) },
            restart: () => Promise.resolve(true),
            logger: { error() {}, info() {}, warn() {} }
        };
        runtime.settings.scale.redis.password = 'in-use-secret';
        await apiIndex.init(null, runtime);
        server = await new Promise(resolve => { const s = apiIndex.apiApp.listen(0, '127.0.0.1', () => resolve(s)); });
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('the dialog OK keeps the saved scaling settings, whatever it sends', async () => {
        const kept = { scale: { enabled: true, role: 'front', redis: { url: 'redis://h', password: 'pw' } }, liveValues: { windowMs: 300 } };
        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify(kept));
        const res = await request(server, 'POST', '/api/settings', {
            language: 'en', scale: { enabled: false, redis: { passwordSet: true } }, liveValues: { windowMs: 1 }, daqQueue: { batchSize: 1 }
        });
        assert.equal(res.statusCode, 200);
        const file = JSON.parse(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'));
        assert.deepEqual(file.scale, kept.scale);
        assert.deepEqual(file.liveValues, kept.liveValues);
        assert.equal(file.daqQueue, undefined);
        assert.equal(file.language, 'en');
    });

    it('GET /api/settings: no Redis password for an administrator (security off), no scale in the public copy', async () => {
        const res = await request(server, 'GET', '/api/settings');
        assert.equal(res.statusCode, 200);
        assert.ok(!res.text.includes('in-use-secret'));
        // security off: every request is an administrator; the public copy is checked on its own
        assert.equal(res.json.scale.redis.passwordSet, true);
        const pub = apiIndex._getPublicSettings(runtime.settings);
        assert.equal(pub.scale, undefined);
        assert.ok(!JSON.stringify(pub).includes('in-use-secret'));
    });
});
