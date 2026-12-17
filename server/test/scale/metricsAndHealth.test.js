'use strict';

// TASK-001 (docs/specs/021-horizontal-scaling): settings 1.9, metrics, GET /api/scale/health and /status

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const utils = require('../../runtime/utils');
const metricsModule = require('../../runtime/metrics');
const scaleApi = require('../../api/scale');

function get(server, route, permission) {
    return new Promise((resolve, reject) => {
        http.get({
            host: '127.0.0.1', port: server.address().port, path: route,
            headers: permission === undefined ? {} : { 'x-permission': JSON.stringify(permission) }
        }, response => {
            let body = '';
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => resolve({ statusCode: response.statusCode, body: body ? JSON.parse(body) : null }));
        }).on('error', reject);
    });
}

describe('Scaling: settings, metrics, health API (021 TASK-001)', () => {

    it('merges the new settings with their defaults and version 1.9 or later', () => {
        const defaults = require('../../settings.default.js');
        // 1.9 added these settings; later specs bump it again (028: 1.91)
        assert.ok(defaults.version >= 1.9, `version ${defaults.version}`);
        const merged = utils.deepMerge(defaults, { version: 1.8, language: 'de' });
        assert.deepEqual(merged.liveValues, { windowMs: 100 });
        assert.deepEqual(merged.daqQueue, { maxSamples: 100000, flushMs: 500, batchSize: 5000 });
        assert.equal(merged.scale.enabled, false);
        assert.equal(merged.scale.role, 'both');
        assert.equal(merged.scale.redis.prefix, 'fuxa');
        assert.equal(merged.language, 'de');
    });

    describe('metrics', () => {
        let t, m;
        beforeEach(() => {
            t = 1000;
            m = metricsModule.create({ now: () => t, eventLoop: false, node: 'n1', role: 'server' });
        });

        it('counts totals and rates per window', () => {
            m.counter('values.in').inc(500);
            t += 5000;
            assert.equal(m.counter('values.in').rate(), 100);     // first window still running: 500 / 5 s
            m.counter('values.in').inc(500);
            t += 5000;
            m.counter('values.in').inc(0);                        // rolls the window: 1000 in 10 s
            assert.equal(m.counter('values.in').rate(), 100);
            assert.equal(m.counter('values.in').total(), 1000);
        });

        it('gives histogram percentiles', () => {
            for (let i = 1; i <= 100; i++) {
                m.histogram('values.delayMs').record(i);
            }
            const p = m.histogram('values.delayMs').percentiles();
            assert.equal(p.count, 100);
            assert.ok(p.p50 >= 45 && p.p50 <= 60, `p50 ${p.p50}`);
            assert.ok(p.p99 >= 95 && p.p99 <= 125, `p99 ${p.p99}`);
        });

        it('builds the snapshot of design §2.1', () => {
            m.gauge('sockets').set(3);
            m.gauge('daq.queued').set(7);
            m.counter('daq.dropped').inc(2);
            const s = m.snapshot();
            assert.equal(s.node, 'n1');
            assert.equal(s.role, 'server');
            assert.equal(s.sockets, 3);
            assert.deepEqual(Object.keys(s.values).sort(), ['delayMs', 'inPerSec', 'outPerSec']);
            assert.equal(s.daq.queued, 7);
            assert.equal(s.daq.droppedTotal, 2);
            assert.deepEqual(Object.keys(s.eventLoop).sort(), ['p50', 'p99']);
            assert.equal(s.bus, undefined);
        });

        it('measures the event-loop delay of the process', () => {
            const real = metricsModule.create({ node: 'n2' });
            const s = real.snapshot();
            assert.equal(typeof s.eventLoop.p99, 'number');
            real.close();
        });
    });

    describe('API', () => {
        let server, scaleStatus;
        beforeEach(async () => {
            scaleStatus = null;
            const m = metricsModule.create({ eventLoop: false, node: 'front-a', role: 'server' });
            const runtime = {
                metrics: m,
                get scale() { return scaleStatus ? { enabled: true, clusterStatus: async () => scaleStatus } : null; },
                logger: { error() {} }
            };
            scaleApi.init(runtime, (req, res, next) => next(), req => JSON.parse(req.headers['x-permission'] || '0'));
            const app = express();
            app.use(scaleApi.app());
            server = http.createServer(app);
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        });
        afterEach(async () => {
            await new Promise(resolve => server.close(resolve));
        });

        it('AC-6: gives the health to an admin only', async () => {
            const admin = await get(server, '/api/scale/health', -1);
            assert.equal(admin.statusCode, 200);
            assert.equal(admin.body.node, 'front-a');
            assert.ok(admin.body.values && admin.body.daq && admin.body.eventLoop);
            assert.equal((await get(server, '/api/scale/health', 4)).statusCode, 401);
        });

        it('AC-6: status without scaled mode lists this server only', async () => {
            const res = await get(server, '/api/scale/status', -1);
            assert.equal(res.statusCode, 200);
            assert.equal(res.body.enabled, false);
            assert.equal(res.body.nodes.length, 1);
            assert.equal(res.body.nodes[0].node, 'front-a');
            assert.deepEqual(res.body.shards, []);
            assert.equal((await get(server, '/api/scale/status', 4)).statusCode, 401);
        });

        it('status in scaled mode comes from the scale module', async () => {
            scaleStatus = { enabled: true, node: 'x', nodes: [], shards: [], projectLeases: [] };
            const res = await get(server, '/api/scale/status', -1);
            assert.deepEqual(res.body, scaleStatus);
        });
    });
});
