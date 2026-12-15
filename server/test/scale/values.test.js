'use strict';

// spec 021 TASK-017: values on the bus (design §4.3): a worker publishes, the fronts load the last values,
// follow the stream and dispatch to their views; a bus outage shows the devices disconnected

const assert = require('node:assert/strict');
const { createHub, createMemoryBus } = require('../helpers/memory-bus');
const valuesModule = require('../../runtime/scale/values');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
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

const tag = (id, value, timestamp) => ({ id, value, timestamp });
const quiet = { info() {}, warn() {}, error() {} };

function front(hub, node, extra) {
    const bus = createMemoryBus(hub, { node });
    const seen = { values: [], status: [] };
    const values = valuesModule.createFront(Object.assign({
        bus, logger: quiet,
        dispatch: (projectId, event) => seen.values.push({ projectId, event }),
        emitStatus: (projectId, deviceId, status) => seen.status.push({ projectId, deviceId, status })
    }, extra || {}));
    return { bus, values, seen, flat: () => seen.values.flatMap(v => Object.values(v.event.values).map(t => `${v.projectId}/${v.event.id}/${t.id}=${t.value}`)) };
}

describe('Values on the bus (spec 021 TASK-017)', () => {
    let hub;
    let worker;
    let publisher;
    const fronts = [];

    beforeEach(() => {
        hub = createHub();
        worker = createMemoryBus(hub, { node: 'w1' });
        publisher = valuesModule.createPublisher({ bus: worker, logger: quiet, epochOf: () => 2 });
    });

    afterEach(async () => {
        for (const f of fronts.splice(0)) {
            f.values.close();
            await f.bus.close();
        }
        await worker.close();
    });

    it('AC 1: the values of a worker reach the views of two fronts', async () => {
        const a = front(hub, 'fa');
        const b = front(hub, 'fb');
        fronts.push(a, b);
        await a.values.follow(1);
        await b.values.follow(1);
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 10, 100) } });
        await publisher.publish(2, { id: 'd9', values: { t9: tag('t9', 1, 100) } });
        await until(() => a.seen.values.length === 1 && b.seen.values.length === 1);
        assert.deepEqual(a.flat(), ['1/d1/t1=10']);
        assert.deepEqual(b.flat(), ['1/d1/t1=10']);
        assert.deepEqual(a.values.getDevicesValues(1), { d1: { t1: { id: 't1', value: 10, timestamp: 100 } } });
        assert.deepEqual(a.values.getTag(1, 't1'), { id: 't1', value: 10, timestamp: 100, deviceId: 'd1' });
        assert.equal(a.values.getTag(1, 'nope'), null);
    });

    it('AC 2: a front starting late loads the last values, then follows the stream without a gap', async () => {
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 1, 100), t2: tag('t2', 'a', 100) } });
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 2, 200), t2: tag('t2', 'a', 100) } });
        const late = front(hub, 'late');
        fronts.push(late);
        await late.values.follow(1);
        assert.deepEqual(late.values.getDevicesValues(1), {
            d1: { t1: { id: 't1', value: 2, timestamp: 200 }, t2: { id: 't2', value: 'a', timestamp: 100 } }
        });
        assert.deepEqual(late.flat().sort(), ['1/d1/t1=2', '1/d1/t2=a']);
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 3, 300), t2: tag('t2', 'a', 100) } });
        await until(() => late.seen.values.length === 2);
        await wait(30);
        // t2 did not change: not sent again
        assert.deepEqual(late.flat().sort(), ['1/d1/t1=2', '1/d1/t1=3', '1/d1/t2=a']);
    });

    it('a value written between the last id and the hash is not sent twice', async () => {
        const f = front(hub, 'f');
        fronts.push(f);
        // the stream entry exists, the hash already has it: reading from an older id sees it again
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 1, 100) } });
        const last = await f.bus.loadLast(1);
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 2, 200) } });
        // simulate: the front read the hash after the second write but the stream from the first id
        const originalLoad = f.bus.loadLast;
        f.bus.loadLast = async (pid) => Object.assign(await originalLoad(pid), { lastId: last.lastId });
        await f.values.follow(1);
        await wait(50);
        assert.deepEqual(f.flat(), ['1/d1/t1=2']);
    });

    it('AC 3: bus down → devices disconnected and values bad; bus up → values flow again without restart', async () => {
        const f = front(hub, 'f', { devicesOf: () => ['d1', 'd2'] });
        fronts.push(f);
        await f.values.follow(1);
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 1, 100) } });
        await until(() => f.seen.values.length === 1);
        hub.down();
        assert.equal(f.values.down, true);
        assert.deepEqual(f.seen.status.sort((x, y) => x.deviceId.localeCompare(y.deviceId)), [
            { projectId: 1, deviceId: 'd1', status: 'connect-error' },
            { projectId: 1, deviceId: 'd2', status: 'connect-error' }
        ]);
        assert.equal(f.values.getDevicesValues(1).d1.t1.quality, valuesModule.BAD_BUS);
        // the worker cannot publish: dropped, not thrown
        assert.equal(await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 2, 200) } }), null);
        hub.up();
        await until(() => f.values.getDevicesValues(1).d1.t1.quality === undefined);
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 3, 300) } });
        await until(() => f.values.getTag(1, 't1').value === 3);
        assert.equal(f.values.down, false);
    });

    it('reconcile follows exactly the running projects', async () => {
        const f = front(hub, 'f');
        fronts.push(f);
        await f.values.reconcile([1, 2]);
        assert.deepEqual(f.values.projects().sort(), [1, 2]);
        await f.values.reconcile([2]);
        assert.deepEqual(f.values.projects(), [2]);
        await publisher.publish(1, { id: 'd1', values: { t1: tag('t1', 1, 100) } });
        await publisher.publish(2, { id: 'd2', values: { t2: tag('t2', 2, 100) } });
        await until(() => f.seen.values.length === 1);
        await wait(30);
        assert.deepEqual(f.flat(), ['2/d2/t2=2']);
    });
});
