'use strict';

// spec 021 TASK-020: the role of a server in the runtime (runtime/index.js) in scaled mode. A front runs no
// device and serves the views through the bus facades; a worker serves no views (sockets refused, API 503 except
// health and scale status) and gives its gateway proxies the remote hub. Scaled mode off: unchanged (the other
// suites).

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createLiveRuntime, token } = require('../helpers/live-runtime');
const { createHub, createMemoryBus } = require('../helpers/memory-bus');
const { memoryControl } = require('../helpers/memory-control');
const api = require('../../api');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

describe('Scaled mode roles in the runtime (spec 021 TASK-020)', function () {
    this.timeout(15000);
    let fixture;

    async function start(role) {
        fixture = await createLiveRuntime({
            settings: { scale: { enabled: true, role: role, node: 'n-' + role, heartbeatMs: 100 }, storage: { type: 'postgres' }, secureEnabled: false },
            scalePing: () => Promise.resolve(),
            scaleBus: (cfg) => createMemoryBus(createHub(), cfg),
            scaleControl: memoryControl(),
            scaleIntervals: { shardsMs: 50, coordinatorMs: 50, leaseMs: 50, cacheMs: 50 }
        });
        await fixture.runtime.start();
        for (let i = 0; i < 100 && !fixture.runtime.scale.cluster; i++) {
            await wait(20);
        }
        assert.ok(fixture.runtime.scale.cluster, 'node started');
        return fixture;
    }

    afterEach(async () => {
        if (fixture) {
            await fixture.runtime.shutdown();
            await fixture.close();
            fixture = null;
        }
    });

    it('front: no devices started, the devices, alarms and scripts are the bus facades, views attach', async () => {
        await start('front');
        assert.deepEqual(fixture.called('devices.start'), []);
        assert.equal(fixture.runtime.devices.isBusFacade, true);
        assert.equal(fixture.runtime.alarmsMgr.isBusFacade, true);
        assert.equal(fixture.runtime.scriptsMgr.isBusFacade, true);
        assert.equal(fixture.runtime.scale.cluster.isWorker(), false);
        const client = await fixture.attached(token('admin', -1));
        assert.ok(client.connected);
    });

    it('worker: devices started with the shard filter, sockets refused, the gateway proxies get the remote hub', async () => {
        await start('worker');
        assert.equal(fixture.called('devices.start').length, 1);
        assert.equal(typeof fixture.env.deviceFilter, 'function');
        assert.equal(fixture.env.deviceFilter({ id: 'x' }), false, 'no shard held yet');
        assert.equal(fixture.runtime.gatewayHub.isRemote, true);
        const client = await fixture.session(token('admin', -1));
        await new Promise(resolve => client.connected ? client.once('disconnect', resolve) : resolve());
        assert.equal(client.connected, false);
    });

    it('both: devices started here and the views attach', async () => {
        await start('both');
        assert.equal(fixture.called('devices.start').length, 1);
        assert.equal(fixture.runtime.devices.isBusFacade, true);
        const client = await fixture.attached(token('admin', -1));
        assert.ok(client.connected);
    });

    it('stop: the node stops and the device filter is removed', async () => {
        await start('both');
        await fixture.runtime.stop();
        assert.equal(fixture.runtime.scale.cluster, null);
        assert.equal(fixture.env.deviceFilter, null);
    });
});

describe('Scaled mode worker API (spec 021 TASK-020)', () => {
    async function get(scale, path) {
        const app = express();
        app.use(api._workerOnlyRoutes({ scale }));
        app.get(/.*/, (req, res) => res.json({ ok: true }));
        const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        try {
            return await new Promise((resolve, reject) => {
                http.get(`http://127.0.0.1:${server.address().port}${path}`, res => {
                    res.resume();
                    res.on('end', () => resolve(res.statusCode));
                }).on('error', reject);
            });
        } finally {
            server.close();
        }
    }

    it('a worker answers only the health, the scale status and the version', async () => {
        const worker = { enabled: true, isFront: () => false };
        assert.equal(await get(worker, '/api/ha/health'), 200);
        assert.equal(await get(worker, '/api/scale/status'), 200);
        assert.equal(await get(worker, '/api/version'), 200);
        assert.equal(await get(worker, '/api/project'), 503);
        assert.equal(await get(worker, '/api/alarms'), 503);
    });

    it('a front, and a server without scaled mode, answer everything', async () => {
        assert.equal(await get({ enabled: true, isFront: () => true }, '/api/project'), 200);
        assert.equal(await get({ enabled: false, isFront: () => true }, '/api/project'), 200);
        assert.equal(await get(null, '/api/project'), 200);
    });
});
