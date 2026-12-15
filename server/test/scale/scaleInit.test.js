'use strict';

// spec 021 TASK-015: scaled mode start (design §4.1): settings and environment, the checks of the
// store and Redis (logged, nothing processed, retried), /api/ha/health on the front servers

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const express = require('express');

const scaleModule = require('../../runtime/scale');
const haApi = require('../../api/ha');
const { createLiveRuntime } = require('../helpers/live-runtime');
const { createHub, createMemoryBus } = require('../helpers/memory-bus');
const { memoryControl } = require('../helpers/memory-control');

function logger() {
    const lines = { info: [], warn: [], error: [] };
    return { lines, info: (m) => lines.info.push(String(m)), warn: (m) => lines.warn.push(String(m)), error: (m) => lines.error.push(String(m)) };
}

const pg = { type: 'postgres' };
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

describe('Scaled mode start (spec 021 TASK-015)', () => {

    describe('config', () => {
        it('reads the role from the settings, FUXA_ROLE wins only in scaled mode', () => {
            assert.equal(scaleModule.config({ scale: { enabled: true, role: 'worker' } }, {}).role, 'worker');
            assert.equal(scaleModule.config({ scale: { enabled: true, role: 'worker' } }, { FUXA_ROLE: 'front' }).role, 'front');
            assert.equal(scaleModule.config({ scale: { enabled: true } }, {}).role, 'both');
            const off = scaleModule.config({ scale: { enabled: false, role: 'worker' } }, { FUXA_ROLE: 'front' });
            assert.equal(off.role, 'worker');
            assert.ok(off.warnings.some(w => w.includes('FUXA_ROLE=front is ignored')));
            const unknown = scaleModule.config({ scale: { enabled: true, role: 'x' } }, { FUXA_ROLE: 'nope' });
            assert.equal(unknown.role, 'both');
            assert.equal(unknown.warnings.length, 2);
            // the gateway role of spec 011 is not a scaled-mode role and is not reported here
            assert.deepEqual(scaleModule.config({ scale: { enabled: true } }, { FUXA_ROLE: 'gateway' }).warnings, []);
        });

        it('node id: FUXA_NODE, scale.node, then the high availability node, then <hostname>:<port>', () => {
            const settings = { uiPort: 1999, scale: { enabled: true, node: 'n-scale' }, ha: { node: 'n-ha' } };
            assert.equal(scaleModule.config(settings, { FUXA_NODE: 'n-env' }).node, 'n-env');
            assert.equal(scaleModule.config(settings, {}).node, 'n-scale');
            assert.equal(scaleModule.config({ uiPort: 1999, scale: {}, ha: { node: 'n-ha' } }, {}).node, 'n-ha');
            assert.equal(scaleModule.config({ uiPort: 1999, scale: {} }, {}).node, `${require('os').hostname()}:1999`);
        });
    });

    describe('checks', () => {
        it('scaled mode off: no check, nothing of the Redis client loaded', async () => {
            const redisPath = path.join(__dirname, '../../runtime/scale/redis.js');
            delete require.cache[redisPath];
            let pinged = 0;
            const scale = scaleModule.create({ settings: { storage: pg }, logger: logger(), ping: () => { pinged++; } });
            assert.deepEqual(await scale.start(), { enabled: false, role: 'both', node: scale.node, state: 'off', reason: null });
            assert.equal(scale.isFront() && scale.isWorker(), true);
            assert.equal(pinged, 0);
            assert.equal(require.cache[redisPath], undefined);
        });

        it('SQLite project store: logged, not ready, checked again', async () => {
            const log = logger();
            const scale = scaleModule.create({ settings: { scale: { enabled: true }, storage: { type: 'sqlite' } }, logger: log, retryMs: 20, ping: () => {} });
            const status = await scale.start();
            assert.equal(status.state, 'waiting');
            assert.match(status.reason, /PostgreSQL/);
            assert.equal(scale.isReady(), false);
            await wait(70);
            assert.equal(log.lines.error.length, 1, 'the same failure is logged once');
            await scale.stop();
        });

        it('Redis unreachable: logged, retried, ready once it answers, then onReady runs', async () => {
            const log = logger();
            let up = false;
            let pings = 0;
            const scale = scaleModule.create({
                settings: { scale: { enabled: true, role: 'front' }, storage: pg }, logger: log, retryMs: 20,
                ping: () => { pings++; return up ? Promise.resolve() : Promise.reject(new Error('ECONNREFUSED')); }
            });
            let started = 0;
            scale.onReady(() => { started++; });
            await scale.start();
            assert.equal(scale.isReady(), false);
            assert.ok(log.lines.error[0].includes('Redis is not reachable') && log.lines.error[0].includes('ECONNREFUSED'));
            assert.equal(scale.health().status, 503);
            await wait(50);
            assert.ok(pings >= 2, 'checked again');
            up = true;
            assert.equal(await scale.whenReady(), true);
            assert.equal(started, 1);
            assert.deepEqual(scale.health(), { status: 200, body: { role: 'front', node: scale.node, ready: true } });
            await scale.stop();
        });

        it('the Redis URL is logged without its password', async () => {
            const log = logger();
            const scale = scaleModule.create({
                settings: { scale: { enabled: true, redis: { url: 'redis://user:secret@127.0.0.1:1' } }, storage: pg },
                logger: log, retryMs: 1000, ping: () => Promise.reject(new Error('down'))
            });
            await scale.start();
            await scale.stop();
            assert.ok(!log.lines.error.join(' ').includes('secret'));
            assert.ok(log.lines.error[0].includes('redis://***@127.0.0.1:1'));
        });

        it('the real PING fails on a port without Redis', async function () {
            this.timeout(15000);
            await assert.rejects(require('../../runtime/scale/redis').ping({ url: 'redis://127.0.0.1:1' }));
        });

        it('the real PING answers with FUXA_TEST_REDIS', async function () {
            if (!process.env.FUXA_TEST_REDIS) {
                this.skip();
            }
            await require('../../runtime/scale/redis').ping({ url: process.env.FUXA_TEST_REDIS });
        });
    });

    describe('/api/ha/health', () => {
        function get(runtime) {
            const app = express();
            haApi.init(runtime, (req, res, next) => next(), () => -1);
            app.use(haApi.app());
            return new Promise((resolve, reject) => {
                const server = app.listen(0, () => {
                    http.get({ port: server.address().port, path: '/api/ha/health' }, (res) => {
                        let text = '';
                        res.on('data', c => { text += c; });
                        res.on('end', () => server.close(() => resolve({ status: res.statusCode, body: JSON.parse(text) })));
                    }).on('error', reject);
                });
            });
        }

        async function readyScale(role) {
            const scale = scaleModule.create({ settings: { scale: { enabled: true, role, node: 'n1' }, storage: pg }, logger: logger(), ping: () => {} });
            await scale.start();
            return scale;
        }

        it('200 on a ready front or both node, 503 on a worker', async () => {
            assert.deepEqual(await get({ scale: await readyScale('front') }), { status: 200, body: { role: 'front', node: 'n1', ready: true } });
            assert.equal((await get({ scale: await readyScale('both') })).status, 200);
            assert.equal((await get({ scale: await readyScale('worker') })).status, 503);
        });

        it('without scaled mode it is the high availability answer', async () => {
            const off = scaleModule.create({ settings: {}, logger: logger() });
            assert.deepEqual(await get({ scale: off, ha: { role: () => 'standby' } }), { status: 503, body: { role: 'standby' } });
            assert.deepEqual(await get({ scale: off }), { status: 200, body: { role: 'active' } });
        });
    });

    describe('runtime', () => {
        let fixture;
        afterEach(async () => {
            if (fixture) {
                await fixture.runtime.shutdown();
                await fixture.close();
                fixture = null;
            }
        });

        it('processes nothing while the checks fail, starts when they pass', async () => {
            let up = false;
            fixture = await createLiveRuntime({
                settings: { scale: { enabled: true, role: 'both' }, storage: pg },
                scaleRetryMs: 20,
                scalePing: () => (up ? Promise.resolve() : Promise.reject(new Error('down'))),
                scaleBus: (cfg) => createMemoryBus(createHub(), cfg),
                scaleControl: memoryControl()
            });
            await fixture.runtime.start();
            assert.deepEqual(fixture.called('devices.start'), []);
            assert.ok(fixture.env.errors.some(m => m.includes('Redis is not reachable')));
            up = true;
            await fixture.runtime.scale.whenReady();
            for (let i = 0; i < 100 && !fixture.called('devices.start').length; i++) {
                await wait(20);
            }
            assert.deepEqual(fixture.env.errors.filter(m => !m.includes('Redis is not reachable')), []);
            assert.equal(fixture.called('devices.start').length, 1);
            assert.equal(fixture.runtime.ha.status().enabled, false);
        });
    });
});
