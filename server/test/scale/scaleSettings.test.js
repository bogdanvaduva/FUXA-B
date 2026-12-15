'use strict';

// TASK-001 (docs/specs/022-scaling-settings-editor): runtime/scale/settings.js and the start-up read

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settingsModule = require('../../runtime/scale/settings');
const utils = require('../../runtime/utils');
const defaults = require('../../settings.default.js');

function inUse() {
    return JSON.parse(JSON.stringify({ scale: defaults.scale, liveValues: defaults.liveValues, daqQueue: defaults.daqQueue }));
}

describe('Scaling settings module (022 TASK-001)', () => {

    describe('fromUser', () => {
        it('reads the saved keys over settings.js, Redis and stream lengths field by field', () => {
            const settings = inUse();
            settingsModule.fromUser(settings, {
                scale: { enabled: true, role: 'front', redis: { url: 'redis://10.0.0.5:6380' }, streamMaxLen: { values: 5000 } },
                liveValues: { windowMs: 250 },
                daqQueue: { flushMs: 1000 },
                language: 'de'
            });
            assert.equal(settings.scale.enabled, true);
            assert.equal(settings.scale.role, 'front');
            assert.equal(settings.scale.redis.url, 'redis://10.0.0.5:6380');
            assert.equal(settings.scale.redis.prefix, 'fuxa');
            assert.equal(settings.scale.heartbeatMs, 2000);
            assert.deepEqual(settings.scale.streamMaxLen, { values: 5000, events: 10000, commands: 10000 });
            assert.deepEqual(settings.liveValues, { windowMs: 250 });
            assert.deepEqual(settings.daqQueue, { maxSamples: 100000, flushMs: 1000, batchSize: 5000 });
            assert.equal(settings.language, undefined);
        });

        it('leaves the settings alone without saved keys', () => {
            const settings = inUse();
            settingsModule.fromUser(settings, { language: 'de' });
            assert.deepEqual(settings, inUse());
            assert.equal(settingsModule.fromUser(settings, null), settings);
        });

        it('main.js reads them after the other user settings', () => {
            const main = fs.readFileSync(path.join(__dirname, '../../main.js'), 'utf8');
            assert.match(main, /require\('\.\/runtime\/scale\/settings'\)\.fromUser\(settings, mysettings\)/);
        });
    });

    describe('validate', () => {
        it('accepts valid values, numbers given as text become numbers', () => {
            const { value, errors } = settingsModule.validate({
                scale: {
                    enabled: true, role: 'worker', node: ' w1 ', heartbeatMs: '1000', commandTimeoutMs: 3000,
                    shardLeaseSeconds: 10, rebalanceMinIntervalSec: 0, streamMaxLen: { values: 200000, events: 1000, commands: 1000 },
                    redis: { url: 'rediss://redis.local:6380', tls: true, prefix: 'plant-1', password: 'pw' }
                },
                liveValues: { windowMs: 0 },
                daqQueue: { maxSamples: 5000, flushMs: 50, batchSize: 1 }
            });
            assert.deepEqual(errors, []);
            assert.equal(value.scale.node, 'w1');
            assert.equal(value.scale.heartbeatMs, 1000);
            assert.equal(value.scale.redis.password, 'pw');
            assert.deepEqual(value.liveValues, { windowMs: 0 });
            assert.deepEqual(value.daqQueue, { maxSamples: 5000, flushMs: 50, batchSize: 1 });
        });

        it('reports every invalid field and keeps the valid ones', () => {
            const { value, errors } = settingsModule.validate({
                scale: {
                    enabled: 'yes', role: 'x', node: 'a\u0001b', heartbeatMs: 10, commandTimeoutMs: 1.5,
                    rebalanceMinIntervalSec: 60,
                    streamMaxLen: { values: 10 },
                    redis: { url: 'http://h', prefix: 'a b', tls: 'on', password: 5 }
                },
                liveValues: { windowMs: 6000 },
                daqQueue: { maxSamples: 10, flushMs: 10, batchSize: 0 }
            });
            const fields = errors.map(e => e.field).sort();
            assert.deepEqual(fields, [
                'daqQueue.batchSize', 'daqQueue.flushMs', 'daqQueue.maxSamples', 'liveValues.windowMs',
                'scale.commandTimeoutMs', 'scale.enabled', 'scale.heartbeatMs', 'scale.node',
                'scale.redis.password', 'scale.redis.prefix', 'scale.redis.tls', 'scale.redis.url',
                'scale.role', 'scale.streamMaxLen.values'
            ]);
            assert.equal(value.scale.rebalanceMinIntervalSec, 60);
            errors.forEach(e => assert.ok(e.message));
        });

        it('refuses a shard lease shorter than 2 s plus two heartbeats, and a lease under 3 s', () => {
            let result = settingsModule.validate({ scale: { shardLeaseSeconds: 5, heartbeatMs: 2000 } });
            assert.deepEqual(result.errors.map(e => e.field), ['scale.shardLeaseSeconds']);
            assert.match(result.errors[0].message, /at least 6 s/);
            result = settingsModule.validate({ scale: { heartbeatMs: 10000 } }, { scale: { shardLeaseSeconds: 15 } });
            assert.deepEqual(result.errors.map(e => e.field), ['scale.shardLeaseSeconds']);
            result = settingsModule.validate({ scale: { shardLeaseSeconds: 2 } });
            assert.deepEqual(result.errors.map(e => e.field), ['scale.shardLeaseSeconds']);
            assert.deepEqual(settingsModule.validate({ scale: { shardLeaseSeconds: 6, heartbeatMs: 2000 } }).errors, []);
        });

        it('checks the Redis address, the Sentinels and the master name', () => {
            let result = settingsModule.validate({ scale: { redis: { url: 'redis://:secret@h:6379' } } });
            assert.deepEqual(result.errors.map(e => e.field), ['scale.redis.url']);
            assert.match(result.errors[0].message, /password field/);
            result = settingsModule.validate({ scale: { redis: { url: '', sentinels: [{ host: 's1', port: 26379 }, { host: '', port: 1 }, { host: 's3', port: 70000 }] } } });
            assert.equal(result.errors.filter(e => e.field === 'scale.redis.sentinels').length, 2);
            result = settingsModule.validate({ scale: { redis: { url: '', sentinels: [{ host: 's1', port: '26379' }], name: '' } } });
            assert.deepEqual(result.errors.map(e => e.field), ['scale.redis.name']);
            result = settingsModule.validate({ scale: { redis: { url: '', sentinels: [{ host: 's1', port: '26379' }] } } });
            assert.deepEqual(result.errors, []);
            assert.deepEqual(result.value.scale.redis.sentinels, [{ host: 's1', port: 26379 }]);
            assert.equal(result.value.scale.redis.name, 'mymaster');
            result = settingsModule.validate({ scale: { redis: { url: '' } } });
            assert.deepEqual(result.errors.map(e => e.field), ['scale.redis.url']);
            result = settingsModule.validate({ scale: { redis: { sentinels: [] } } });
            assert.equal(result.value.scale.redis.sentinels, null);
        });

        it('refuses blocks that are not objects', () => {
            const { errors } = settingsModule.validate({ scale: 1, liveValues: [], daqQueue: 'x' });
            assert.deepEqual(errors.map(e => e.field), ['scale', 'liveValues', 'daqQueue']);
        });
    });

    describe('secrets', () => {
        it('keeps the saved password when none is given, clears it on request, takes the URL password over', () => {
            const saved = { url: 'redis://h:6379', password: 'old', sentinelPassword: 'sold', prefix: 'fuxa' };
            assert.equal(settingsModule.mergeSecrets({ url: 'redis://h2:6379', password: '' }, saved).password, 'old');
            assert.equal(settingsModule.mergeSecrets({ password: 'new' }, saved).password, 'new');
            const cleared = settingsModule.mergeSecrets({ clearPassword: true, clearSentinelPassword: true }, saved);
            assert.equal(cleared.password, '');
            assert.equal(cleared.sentinelPassword, undefined);
            assert.equal(cleared.clearPassword, undefined);
            assert.equal(settingsModule.mergeSecrets({}, saved).sentinelPassword, 'sold');
            const fromUrl = settingsModule.mergeSecrets({ prefix: 'p' }, { url: 'redis://user:p%40ss@h:6379' });
            assert.equal(fromUrl.password, 'p@ss');
            assert.equal(fromUrl.url, 'redis://user@h:6379');
            assert.deepEqual(settingsModule.mergeSecrets({ tls: true }, { tls: { ca: 'CA' } }).tls, { ca: 'CA' });
            assert.equal(settingsModule.mergeSecrets({ tls: false }, { tls: { ca: 'CA' } }).tls, false);
        });

        it('the browser copy has no password, URL password, Sentinel password or TLS material', () => {
            const copy = settingsModule.sanitizeScale({
                enabled: true,
                redis: { url: 'redis://:pw1@h:6379', password: 'pw2', sentinelPassword: 'pw3', tls: { key: 'KEY' } }
            });
            const text = JSON.stringify(copy);
            ['pw1', 'pw2', 'pw3', 'KEY'].forEach(secret => assert.ok(!text.includes(secret), secret));
            assert.equal(copy.redis.url, 'redis://h:6379');
            assert.equal(copy.redis.passwordSet, true);
            assert.equal(copy.redis.sentinelPasswordSet, true);
            assert.equal(copy.redis.tls, true);
            assert.equal(copy.redis.tlsOptions, true);
            assert.equal(settingsModule.sanitizeScale({ redis: { url: 'redis://h' } }).redis.passwordSet, false);
        });

        it('GET /api/settings copy (utils.getSanitizedSettings) has no Redis password', () => {
            const copy = utils.getSanitizedSettings({ scale: { redis: { url: 'redis://h', password: 'secret' } } });
            assert.ok(!JSON.stringify(copy).includes('secret'));
            assert.equal(copy.scale.redis.passwordSet, true);
        });
    });

    describe('next start and changes', () => {
        it('lists the settings that need a restart, not the live-value window, never a secret value', () => {
            const current = inUse();
            current.scale.redis.password = 'old-secret';
            const nextSettings = settingsModule.next(current, {
                scale: { role: 'front', redis: { password: 'new-secret' } },
                liveValues: { windowMs: 500 },
                daqQueue: { batchSize: 100 }
            });
            assert.equal(nextSettings.scale.role, 'front');
            assert.equal(nextSettings.liveValues.windowMs, 500);
            const changed = settingsModule.changes(current, nextSettings);
            assert.deepEqual(changed.sort(), ['daqQueue.batchSize', 'scale.redis.password', 'scale.role']);
            assert.deepEqual(settingsModule.changes(current, settingsModule.next(current, { liveValues: { windowMs: 1 } })), []);
            assert.equal(current.scale.role, 'both', 'the settings in use are not changed');
        });
    });
});
