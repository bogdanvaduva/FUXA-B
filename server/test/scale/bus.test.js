'use strict';

// spec 021 TASK-016: the bus contract (design §4.2, data-model §3), on the in-memory hub and, with
// FUXA_TEST_REDIS (test/compose.redis.yml), on a real Redis

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const busModule = require('../../runtime/scale/bus');
const { createHub, createMemoryBus } = require('../helpers/memory-bus');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

async function until(check, ms = 3000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (check()) {
            return;
        }
        await wait(10);
    }
    assert.fail('condition not met in time');
}

function memoryBackend() {
    const hub = createHub();
    return {
        name: 'memory',
        bus: (node, extra) => createMemoryBus(hub, Object.assign({ node }, extra || {})),
        async whenConnected() {},
        async cleanup() {}
    };
}

function redisBackend(url) {
    const prefix = `fuxa-test-${crypto.randomBytes(4).toString('hex')}`;
    const buses = [];
    return {
        name: 'redis',
        bus(node, extra) {
            const bus = busModule.create({
                config: Object.assign({ node, redis: { url, prefix }, commandTimeoutMs: 1000 }, extra || {}),
                logger: quiet
            });
            buses.push(bus);
            return bus;
        },
        async whenConnected(bus) {
            await until(() => bus.connected, 5000);
        },
        async cleanup() {
            for (const bus of buses) {
                await bus.close();
            }
            const client = require('../../runtime/scale/redis').createClient({ url }, { enableOfflineQueue: true });
            const keys = await client.keys(`${prefix}:*`);
            if (keys.length) {
                await client.del(...keys);
            }
            client.disconnect();
        }
    };
}

const backends = [memoryBackend];
if (process.env.FUXA_TEST_REDIS) {
    backends.push(() => redisBackend(process.env.FUXA_TEST_REDIS));
}

for (const makeBackend of backends) {
    describe(`Scaled mode bus contract: ${makeBackend().name} (spec 021 TASK-016)`, function () {
        this.timeout(10000);
        let backend;
        let a;
        let b;

        beforeEach(async () => {
            backend = makeBackend();
            a = backend.bus('a');
            b = backend.bus('b');
            await backend.whenConnected(a);
            await backend.whenConnected(b);
        });

        afterEach(async () => {
            await a.close();
            await b.close();
            await backend.cleanup();
        });

        it('values: published by one node, read by another, last value per tag', async () => {
            const got = [];
            const reader = b.readValues(7, '$', (batch) => { got.push(batch); });
            await reader.ready;
            await a.publishValues(7, 'd1', { t1: { id: 't1', value: 1, timestamp: 100 }, t2: { id: 't2', value: 'x', timestamp: 100, quality: 'bad' } }, 3);
            await a.publishValues(7, 'd1', [{ id: 't1', value: 2, timestamp: 200 }], 3);
            await until(() => got.length === 2);
            assert.equal(got[0].deviceId, 'd1');
            assert.equal(got[0].node, 'a');
            assert.equal(got[0].epoch, 3);
            assert.deepEqual(got[0].values, [{ id: 't1', value: 1, timestamp: 100 }, { id: 't2', value: 'x', timestamp: 100, quality: 'bad' }]);
            assert.deepEqual(got[1].values, [{ id: 't1', value: 2, timestamp: 200 }]);
            const last = await b.loadLast(7);
            assert.equal(last.lastId, got[1].id);
            assert.deepEqual(last.values.get('t1'), { deviceId: 'd1', value: 2, timestamp: 200 });
            assert.deepEqual(last.values.get('t2'), { deviceId: 'd1', value: 'x', timestamp: 100, quality: 'bad' });
            reader.stop();
        });

        it('values: reading from the id of loadLast misses nothing and repeats nothing', async () => {
            await a.publishValues(8, 'd1', [{ id: 't1', value: 1, timestamp: 1 }], 1);
            const last = await b.loadLast(8);
            await a.publishValues(8, 'd1', [{ id: 't1', value: 2, timestamp: 2 }], 1);
            const got = [];
            const reader = b.readValues(8, last.lastId, (batch) => { got.push(...batch.values.map(v => v.value)); });
            await until(() => got.length >= 1);
            await wait(50);
            assert.deepEqual(got, [2]);
            reader.stop();
            assert.deepEqual((await b.loadLast(99)).lastId, '0-0');
        });

        it('values: binary values are sent as arrays', () => {
            assert.deepEqual(busModule.encodeValues([{ id: 't', value: Buffer.from([1, 2]), timestamp: 5 }]), [['t', [1, 2], 5, null]]);
        });

        it('values: the array indexed by tag id of the drivers (length 0) is encoded', () => {
            const varsValue = [];
            varsValue['t_a'] = { id: 't_a', value: 1.65, timestamp: 5, quality: 'good' };
            assert.equal(varsValue.length, 0);
            assert.deepEqual(busModule.encodeValues(varsValue), [['t_a', 1.65, 5, 'good']]);
        });

        it('events: in order to the readers of the project; the alarms snapshot is kept', async () => {
            const got = [];
            const reader = b.readEvents(7, '$', (event) => { got.push(event); });
            await reader.ready;
            await a.publishEvent(7, 'device-status', { id: 'd1', status: 'connect-ok' });
            await a.publishEvent(7, 'alarms-snapshot', [{ name: 'al1' }]);
            await until(() => got.length === 2);
            assert.deepEqual(got.map(e => [e.type, e.data]), [
                ['device-status', { id: 'd1', status: 'connect-ok' }],
                ['alarms-snapshot', [{ name: 'al1' }]]
            ]);
            assert.deepEqual(await b.getAlarms(7), [{ name: 'al1' }]);
            assert.equal(await b.getAlarms(8), null);
            reader.stop();
        });

        it('commands: served by the target node, the reply and the remote error come back', async () => {
            const seen = [];
            const server = b.serveCommands(async (cmd) => {
                seen.push(cmd);
                if (cmd.type === 'fail') {
                    throw Object.assign(new Error('device busy'), { code: 'refused' });
                }
                return { echo: cmd.args };
            });
            await server.ready;
            assert.deepEqual(await a.sendCommand('b', { type: 'write', args: [1, 2] }), { echo: [1, 2] });
            assert.equal(seen[0].from, 'a');
            assert.equal(seen[0].type, 'write');
            assert.ok(seen[0].deadline > Date.now() - 5000);
            await assert.rejects(a.sendCommand('b', { type: 'fail' }), (err) => err.code === 'refused' && err.message === 'device busy');
            server.stop();
        });

        it('commands: no reply before the deadline is a timeout, and a command past its deadline is never run', async () => {
            await assert.rejects(a.sendCommand('c', { type: 'write' }, { timeoutMs: 100 }), (err) => err.code === 'timeout');
            const c = backend.bus('c');
            await backend.whenConnected(c);
            const run = [];
            // a server that starts later reads from its start: the late command is not delivered;
            // one delivered after its deadline is dropped
            const server = c.serveCommands(async (cmd) => { run.push(cmd.type); return true; });
            await server.ready;
            assert.equal(await a.sendCommand('c', { type: 'now' }), true);
            assert.deepEqual(run, ['now']);
            server.stop();
            await c.close();
        });

        it('a command delivered past its deadline is dropped', async () => {
            const run = [];
            const server = b.serveCommands(async (cmd) => { run.push(cmd.type); await wait(150); return true; });
            await server.ready;
            const first = a.sendCommand('b', { type: 'slow' }, { timeoutMs: 1000 });
            // queued behind the slow one, its deadline passes before it is read
            await assert.rejects(a.sendCommand('b', { type: 'late' }, { timeoutMs: 50 }), (err) => err.code === 'timeout');
            await first;
            await wait(50);
            assert.deepEqual(run, ['slow']);
            server.stop();
        });

        it('gateways: the front node of a gateway', async () => {
            await a.setGateway('gw1', 'a');
            assert.deepEqual(await b.getGateways(), { gw1: 'a' });
            await a.setGateway('gw1', null);
            assert.deepEqual(await b.getGateways(), {});
        });
    });
}

describe('Scaled mode bus: Redis down (spec 021 TASK-016)', () => {
    it('commands and writes reject at once with bus-unavailable; down and up events; readers go on', async () => {
        const hub = createHub();
        const a = createMemoryBus(hub, { node: 'a' });
        const b = createMemoryBus(hub, { node: 'b' });
        const events = [];
        a.on('down', () => events.push('down'));
        a.on('up', () => events.push('up'));
        const got = [];
        const reader = b.readValues(1, '$', (batch) => { got.push(batch.values[0].value); });
        await reader.ready;
        const server = b.serveCommands(async () => 'ok');
        await server.ready;
        // a command in flight fails when the connection goes
        const inFlight = a.sendCommand('x', { type: 'write' }, { timeoutMs: 5000 });
        await wait(10);
        hub.down();
        await assert.rejects(inFlight, (err) => err.code === 'bus-unavailable');
        assert.equal(a.connected, false);
        const started = Date.now();
        await assert.rejects(a.sendCommand('b', { type: 'write' }), (err) => err.code === 'bus-unavailable');
        await assert.rejects(a.publishValues(1, 'd', [{ id: 't', value: 1, timestamp: 1 }]), (err) => err.code === 'bus-unavailable');
        assert.ok(Date.now() - started < 100, 'at once');
        hub.up();
        assert.deepEqual(events, ['down', 'up']);
        await a.publishValues(1, 'd', [{ id: 't', value: 5, timestamp: 5 }]);
        await until(() => got.length === 1);
        assert.deepEqual(got, [5]);
        assert.equal(await a.sendCommand('b', { type: 'write' }), 'ok');
        reader.stop();
        server.stop();
        await a.close();
        await b.close();
    });

    it('a real bus without Redis is not connected and rejects at once', async function () {
        this.timeout(5000);
        const bus = busModule.create({ config: { node: 'z', redis: { url: 'redis://127.0.0.1:1' } }, logger: quiet });
        await assert.rejects(bus.sendCommand('b', { type: 'write' }), (err) => err.code === 'bus-unavailable');
        await bus.close();
    });
});
