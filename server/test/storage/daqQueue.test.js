'use strict';

// TASK-004 (docs/specs/021-horizontal-scaling): DAQ write queue and the SQLite addDaqBatch

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const DaqQueue = require('../../runtime/storage/daq-queue');
const metricsModule = require('../../runtime/metrics');
const sqliteDaq = require('../../runtime/storage/sqlite/index');

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const tag = (id, value, extra) => Object.assign({ id, value, timestamp: 1000, daq: { enabled: true } }, extra || {});

function logger() {
    const log = { info: [], warn: [], error: [] };
    return { log, info: m => log.info.push(m), warn: m => log.warn.push(m), error: m => log.error.push(m) };
}

describe('DAQ write queue (021 TASK-004)', () => {
    let batches, node, metrics, log, t;

    beforeEach(() => {
        batches = [];
        t = 0;
        node = { addDaqBatch: async (entries) => { batches.push(entries); } };
        metrics = metricsModule.create({ eventLoop: false });
        log = logger();
    });

    function queue(daqQueue, extra) {
        return DaqQueue.create(Object.assign({ node, settings: { daqQueue }, logger: log, metrics, now: () => t }, extra || {}));
    }

    it('writes the samples in one addDaqBatch call, in order, with a copy of the tags', async () => {
        const q = queue({ flushMs: 10, batchSize: 100, maxSamples: 1000 });
        const tags = { t1: tag('t1', 1), t2: tag('t2', 2, { daq: { enabled: false } }) };
        q.add(tags, 'dev', 'd1');
        tags.t1.value = 99;                                      // the driver mutates its tag later
        q.add({ t3: tag('t3', 3) }, 'dev2', 'd2');
        await tick(30);
        assert.equal(batches.length, 1);
        assert.deepEqual(batches[0].map(e => [e.deviceId, Object.keys(e.tags), Object.values(e.tags).map(x => x.value)]),
            [['d1', ['t1'], [1]], ['d2', ['t3'], [3]]]);
        assert.equal(metrics.counter('daq.written').total(), 2);
        assert.equal(metrics.gauge('daq.queued').value(), 0);
    });

    it('ignores tags without DAQ and keeps restored ones', async () => {
        const q = queue({ flushMs: 5 });
        q.add({ a: { id: 'a', value: 1 }, b: tag('b', 2, { daq: { enabled: false, restored: true } }) }, 'dev', 'd1');
        await q.flush();
        assert.deepEqual(Object.keys(batches[0][0].tags), ['b']);
    });

    it('flushes at once when batchSize samples are queued, and splits batches', async () => {
        const q = queue({ flushMs: 10000, batchSize: 2, maxSamples: 1000 });
        q.add({ t1: tag('t1', 1) }, 'dev', 'd1');
        assert.equal(batches.length, 0);
        q.add({ t2: tag('t2', 2) }, 'dev', 'd1');
        q.add({ t3: tag('t3', 3) }, 'dev', 'd1');
        await q.flush();
        assert.deepEqual(batches.map(b => b.length), [2, 1]);
    });

    it('AC-4: drops the oldest beyond maxSamples, counts and logs at most once a minute', async () => {
        node.addDaqBatch = async () => { throw new Error('down'); };
        const q = queue({ flushMs: 100000, batchSize: 100000, maxSamples: 3 });
        for (let i = 0; i < 5; i++) {
            q.add({ ['t' + i]: tag('t' + i, i) }, 'dev', 'd1');
        }
        assert.equal(q.size(), 3);
        assert.equal(metrics.counter('daq.dropped').total(), 2);
        assert.equal(log.log.warn.length, 1);
        q.add({ x: tag('x', 1) }, 'dev', 'd1');
        assert.equal(log.log.warn.length, 1);                      // same minute
        t += 60000;
        q.add({ y: tag('y', 1) }, 'dev', 'd1');
        assert.equal(log.log.warn.length, 2);
        assert.equal(metrics.counter('daq.dropped').total(), 4);
    });

    it('AC-4: keeps a failed batch and writes it when the backend is back', async () => {
        let down = true;
        node.addDaqBatch = async (entries) => {
            if (down) {
                throw new Error('down');
            }
            batches.push(entries);
        };
        const q = queue({ flushMs: 100000, maxSamples: 100 });
        q.add({ t1: tag('t1', 1) }, 'dev', 'd1');
        await q.flush();
        assert.equal(q.size(), 1);
        assert.equal(batches.length, 0);
        down = false;
        await q.flush();
        assert.equal(q.size(), 0);
        assert.deepEqual(Object.keys(batches[0][0].tags), ['t1']);
    });

    it('calls addDaqValues per entry for a node without addDaqBatch', async () => {
        const calls = [];
        const q = DaqQueue.create({ node: { addDaqValues: (tags, name, id) => calls.push([id, Object.keys(tags)]) }, settings: {}, logger: log });
        q.add({ t1: tag('t1', 1) }, 'dev', 'd1');
        q.add({ t2: tag('t2', 2) }, 'dev', 'd2');
        await q.flush();
        assert.deepEqual(calls, [['d1', ['t1']], ['d2', ['t2']]]);
    });

    it('never makes add() wait, and close writes what is queued', async () => {
        let release;
        node.addDaqBatch = (entries) => new Promise(resolve => { release = () => { batches.push(entries); resolve(); }; });
        const q = queue({ flushMs: 100000, batchSize: 1 });
        q.add({ t1: tag('t1', 1) }, 'dev', 'd1');           // starts a flush that hangs
        q.add({ t2: tag('t2', 2) }, 'dev', 'd1');           // returns at once
        const closing = q.close();
        await tick(5);
        release();
        await tick(5);
        release();
        await closing;
        assert.deepEqual(batches.map(b => Object.keys(b[0].tags)), [['t1'], ['t2']]);
        q.add({ t3: tag('t3', 3) }, 'dev', 'd1');           // after close: ignored
        assert.equal(q.size(), 0);
    });
});

describe('SQLite addDaqBatch (021 TASK-004)', function () {
    let dbDir, node, log;

    beforeEach(async () => {
        dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-daqbatch-'));
        log = logger();
        node = sqliteDaq.create({ dbDir, daqTokenizer: 0 }, log, 'dev-batch', null);
        const props = { t1: { id: 't1', name: 'T1', type: 'number' }, t2: { id: 't2', name: 'T2', type: 'number' } };
        node.setCall(id => props[id]);
        const deadline = Date.now() + 3000;
        while (!log.log.info.some(m => m.includes('load-map successful')) || !log.log.info.some(m => m.includes('connected-to-data'))) {
            assert.ok(Date.now() < deadline, 'node ready');
            await tick(5);
        }
    });

    afterEach(async () => {
        await node.close();
        fs.rmSync(dbDir, { recursive: true, force: true });
    });

    it('AC-4: maps new tags and stores every value of the batch with its sample time', async () => {
        const written = await node.addDaqBatch([
            { tags: { t1: tag('t1', 1, { timestamp: 1000 }), t2: tag('t2', 2, { timestamp: 1000 }) }, deviceId: 'd', deviceName: 'd', ts: 5000 },
            { tags: { t1: tag('t1', 3, { timestamp: 2000 }) }, deviceId: 'd', deviceName: 'd', ts: 6000 },
            { tags: { t2: tag('t2', 4, { timestamp: undefined }) }, deviceId: 'd', deviceName: 'd', ts: 7000 }
        ]);
        assert.equal(written, 4);
        const t1 = await node.getDaqValue('t1', 0, 10000);
        assert.deepEqual(t1.map(r => [r.dt, Number(r.value)]), [[1000, 1], [2000, 3]]);
        const t2 = await node.getDaqValue('t2', 0, 10000);
        assert.deepEqual(t2.map(r => [r.dt, Number(r.value)]), [[1000, 2], [7000, 4]]);
    });

    it('writes 5000 samples in one transaction quickly', async () => {
        const entries = [];
        for (let i = 0; i < 2500; i++) {
            entries.push({ tags: { t1: tag('t1', i, { timestamp: i + 1 }), t2: tag('t2', i, { timestamp: i + 1 }) }, deviceId: 'd', ts: i + 1 });
        }
        const started = Date.now();
        assert.equal(await node.addDaqBatch(entries), 5000);
        assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
        assert.equal((await node.getDaqValue('t1', 0, 100000)).length, 2500);
    });
});
