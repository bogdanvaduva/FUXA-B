'use strict';

// spec 021 TASK-020 … TASK-027: a scaled installation (2 fronts, 2 workers) in one process with simulated
// devices (test/helpers/scale-cluster.js): on the memory bus and control plane always, and on Redis + PostgreSQL
// when FUXA_TEST_REDIS and FUXA_TEST_PG are set (TASK-027).

const assert = require('node:assert/strict');
const { createCluster } = require('../helpers/scale-cluster');

const REAL = !!(process.env.FUXA_TEST_REDIS && process.env.FUXA_TEST_PG);

const DEVICES = {
    a: { id: 'a', name: 'A', enabled: true, tags: { ta1: { id: 'ta1', name: 'ta1' } } },
    b: { id: 'b', name: 'B', enabled: true, tags: { tb1: { id: 'tb1', name: 'tb1' } } },
    g1: { id: 'g1', name: 'G1', enabled: true, gateway: 'gw1', tags: { tg1: { id: 'tg1', name: 'tg1' } } },
    g2: { id: 'g2', name: 'G2', enabled: true, gateway: 'gw1', tags: { tg2: { id: 'tg2', name: 'tg2' } } }
};

const lastValue = (views, tagId) => {
    for (let i = views.values.length - 1; i >= 0; i--) {
        const tag = views.values[i].values[tagId];
        if (tag) {
            return tag.value;
        }
    }
    return undefined;
};

function fakeHub() {
    const listeners = new Map();
    const hub = {
        writes: [],
        connected: new Set(['gw1']),
        subscribe(pid, deviceId, fn) {
            const k = `${pid}|${deviceId}`;
            listeners.set(k, (listeners.get(k) || new Set()).add(fn));
            return () => listeners.get(k).delete(fn);
        },
        isConnected: (id) => hub.connected.has(id),
        getEntry: () => ({ values: { tg1: { value: 1, ts: 1000 } }, status: 'connect-ok', receivedAt: 1000 }),
        write: async (gatewayId, pid, deviceId, tagId, value) => { hub.writes.push([gatewayId, deviceId, tagId, value]); return true; },
        browse: async () => ['node'],
        readNodeAttribute: async () => ({}),
        emit(pid, deviceId, event) {
            (listeners.get(`${pid}|${deviceId}`) || new Set()).forEach(fn => fn(event));
        }
    };
    return hub;
}

function suite(title, real) {
    describe(title, function () {
        this.timeout(30000);
        let cluster, f1, f2, w1, w2;

        before(async () => {
            cluster = await createCluster({ real, devices: DEVICES, scripts: [{ id: 's1', name: 's1' }] });
            f1 = await cluster.add('f1', 'front');
            f2 = await cluster.add('f2', 'front');
            w1 = await cluster.add('w1', 'worker');
            w2 = await cluster.add('w2', 'worker');
            await cluster.until(() => ['a', 'b', 'g1', 'g2'].every(id => cluster.runnerOf(id)), 15000, 'every device running');
        });
        after(async () => {
            await cluster && cluster.close();
        });

        const worker = (name) => cluster.nodes.get(name);
        const runner = (deviceId) => worker(cluster.runnerOf(deviceId));

        it('TASK-020: the fronts run no device, the workers share them; the gateway devices stay together', () => {
            assert.equal(f1.devices.running.size, 0);
            assert.equal(f2.devices.running.size, 0);
            assert.equal(f1.node.devices.isBusFacade, true);
            assert.equal(cluster.runnerOf('g1'), cluster.runnerOf('g2'), 'one shard gw:gw1');
            assert.ok(['w1', 'w2'].includes(cluster.runnerOf('a')));
            assert.equal(w1.devices.running.size + w2.devices.running.size, 4);
            assert.deepEqual(cluster.overlaps, []);
        });

        it('AC-9, AC-11: a value read on a worker reaches the views of both fronts and their value cache', async () => {
            runner('a').devices.read('a', 'ta1', 42);
            await cluster.until(() => lastValue(f1.views, 'ta1') === 42 && lastValue(f2.views, 'ta1') === 42, 5000, 'value on both fronts');
            assert.equal(f2.node.devices.getTagValue('ta1'), 42);
            assert.equal(f1.node.devices.getDevicesValues().a.ta1.value, 42);
        });

        it('AC-11: a write from a front reaches the owner of the device; the new value comes back', async () => {
            await f1.node.devices.setTagValue('tb1', 7);
            assert.deepEqual(runner('b').devices.writes.slice(-1), [['b', 'tb1', 7]]);
            await cluster.until(() => lastValue(f2.views, 'tb1') === 7, 5000, 'written value on f2');
        });

        it('device status of the workers reaches the views', async () => {
            await cluster.until(() => f1.views.status.some(s => s.id === 'a' && s.status === 'connect-ok'), 12000, 'status');
            assert.equal(f2.node.devices.getDevicesStatus().a, 'connect-ok');
        });

        it('AC-16, AC-17: one worker runs the project managers; its alarms reach the fronts, the ack goes to it', async () => {
            const holder = await cluster.until(() => [w1, w2].find(w => w.node.isProjectWorker()), 10000, 'project worker');
            assert.equal([w1, w2].filter(w => w.node.isProjectWorker()).length, 1);
            holder.node.projectWorker.alarmsMgr.raise({ name: 'hi', type: 'high', status: 'N', ontime: Date.now() });
            await cluster.until(() => f1.node.alarmsMgr.getSnapshot().length === 1 && f2.node.alarmsMgr.getSnapshot().length === 1, 5000, 'alarms snapshot');
            assert.ok(f1.views.alarms > 0);
            await f2.node.alarmsMgr.setAlarmAck('hi', 'u1', -1);
            assert.deepEqual(cluster.managerLog.filter(l => l[0] === 'alarm-ack').slice(-1), [['alarm-ack', 'hi', 'u1']]);
        });

        it('run script from a front runs on the project worker; its tag write reaches the device owner', async () => {
            assert.equal(await f1.node.scriptsMgr.runScript({ id: 's1', name: 's1', write: { tagId: 'ta1', value: 5 } }), 'ran');
            assert.deepEqual(runner('a').devices.writes.slice(-1), [['a', 'ta1', 5]]);
        });

        it('TASK-021, AC-6: the status lists the nodes, the shards with owner and target, the project lease', async () => {
            await cluster.until(async () => (await f1.node.status()).nodes.filter(n => n.alive).length === 4, 5000, 'four alive nodes');
            const status = await f1.node.status();
            assert.deepEqual(status.nodes.map(n => [n.node, n.role]).sort(), [['f1', 'front'], ['f2', 'front'], ['w1', 'worker'], ['w2', 'worker']]);
            assert.ok(status.nodes.every(n => n.settingsDiffer === false));
            const shards = status.shards.filter(s => s.owner);
            assert.deepEqual(shards.map(s => s.shard).sort(), ['d:a', 'd:b', 'gw:gw1']);
            assert.ok(shards.every(s => s.owner === s.target));
            assert.equal(status.projectLeases.length, 1);
            assert.ok(['w1', 'w2'].includes(status.coordinator));
        });

        it('AC-15: a device added, changed and removed in the editor: only its owner starts, restarts or stops it', async () => {
            const next = JSON.parse(JSON.stringify(DEVICES));
            next.c = { id: 'c', name: 'C', enabled: true, tags: { tc1: { id: 'tc1', name: 'tc1' } } };
            cluster.setDefinitions(next);
            await Promise.all(Array.from(cluster.nodes.values()).map(n => n.node.projectChanged()));
            await cluster.until(() => cluster.runnerOf('c'), 10000, 'device c started');
            const owner = cluster.runnerOf('c');
            const other = owner === 'w1' ? w2 : w1;
            const starts = () => other.devices.running.has('a') ? 1 : 0;
            const beforeOther = starts();
            // change b: restarted by its owner only
            next.b.tags.tb2 = { id: 'tb2', name: 'tb2' };
            cluster.setDefinitions(next);
            const results = await Promise.all([w1, w2].map(w => w.node.projectChanged()));
            const restarted = results.map(r => r.updated);
            assert.deepEqual(restarted.filter(list => list.includes('b')).length, 1, `b restarted once: ${JSON.stringify(restarted)}`);
            assert.equal(starts(), beforeOther);
            // remove a
            delete next.a;
            cluster.setDefinitions(next);
            await Promise.all(Array.from(cluster.nodes.values()).map(n => n.node.projectChanged()));
            await cluster.until(() => !cluster.runnerOf('a'), 5000, 'device a stopped');
            assert.ok(cluster.runnerOf('c'));
            assert.deepEqual(cluster.overlaps, []);
        });

        it('AC-12, AC-14: a worker crashes: the other worker takes its shards and the project managers; values flow again', async () => {
            const victim = cluster.runnerOf('b');
            const survivor = victim === 'w1' ? w2 : w1;
            await cluster.kill(victim);
            await cluster.until(() => ['b', 'c', 'g1', 'g2'].every(id => cluster.runnerOf(id) === survivor.name), 20000, 'takeover');
            await cluster.until(() => survivor.node.isProjectWorker(), 10000, 'project worker taken over');
            survivor.devices.read('b', 'tb1', 99);
            await cluster.until(() => lastValue(f1.views, 'tb1') === 99, 5000, 'value after takeover');
            assert.deepEqual(cluster.overlaps, []);
        });
    });
}

suite('Scaled installation in memory: 2 fronts, 2 workers (spec 021 TASK-020…TASK-026)', false);
if (REAL) {
    suite('Scaled installation on Redis + PostgreSQL: 2 fronts, 2 workers (spec 021 TASK-027)', true);
} else {
    describe.skip('Scaled installation on Redis + PostgreSQL: 2 fronts, 2 workers (spec 021 TASK-027, needs FUXA_TEST_REDIS and FUXA_TEST_PG)', () => {});
}

describe('Gateways in scaled mode (spec 021 TASK-025, AC-10)', function () {
    this.timeout(20000);
    let cluster, hub, f1, w1;

    before(async () => {
        hub = fakeHub();
        cluster = await createCluster({ devices: DEVICES });
        f1 = await cluster.add('f1', 'front', { hub });
        w1 = await cluster.add('w1', 'worker');
        await cluster.until(() => ['a', 'g1'].every(id => cluster.runnerOf(id)), 10000, 'devices running');
        await cluster.until(async () => w1.node.gatewayHub.isConnected('gw1') || (await w1.node.parts.remote.refresh(), false), 5000, 'gateway known');
    });
    after(async () => cluster && cluster.close());

    it('the events of a gateway connected to a front reach the hub of the owning worker', async () => {
        const received = [];
        w1.node.gatewayHub.subscribe(1, 'g1', (event) => received.push(event));
        // the subscription loads the current entry from the front
        await cluster.until(() => received.some(e => e.type === 'values' && e.values.tg1.value === 1), 5000, 'entry');
        hub.emit(1, 'g1', { type: 'values', values: { tg1: { value: 3, ts: 2000 } } });
        hub.emit(1, 'g1', { type: 'backfill', values: { tg1: { value: 2, ts: 1500 } } });
        await cluster.until(() => received.some(e => e.type === 'backfill') && received.some(e => e.type === 'values' && e.values.tg1.value === 3), 5000, 'forwarded');
        assert.equal(w1.node.gatewayHub.getEntry(1, 'g1').values.tg1.value, 3);
    });

    it('a write from the worker reaches the gateway through the front it is connected to', async () => {
        assert.equal(await w1.node.gatewayHub.write('gw1', 1, 'g1', 'tg1', 9), true);
        assert.deepEqual(hub.writes, [['gw1', 'g1', 'tg1', 9]]);
        assert.deepEqual(await w1.node.gatewayHub.browse('gw1', 1, 'g1', 'x'), ['node']);
    });

    it('the gateway disconnects: the bus no longer names the front', async () => {
        hub.connected.delete('gw1');
        await f1.node.parts.gatewaysFront.refresh();
        await w1.node.parts.remote.refresh();
        assert.equal(w1.node.gatewayHub.isConnected('gw1'), false);
        assert.equal(await w1.node.gatewayHub.write('gw1', 1, 'g1', 'tg1', 1), false);
    });
});
