'use strict';

// spec 021 TASK-022, TASK-023, TASK-024: shard keys, the worker's shard leases with fencing (never two owners),
// the coordinator's assignment (spread within ±20 %, fewest moves, at most once per rebalanceMinIntervalSec,
// a dead worker's shards reassigned at once) and the project lease (one project worker, takeover).

const assert = require('node:assert/strict');
const shards = require('../../runtime/scale/shards');
const coordinator = require('../../runtime/scale/coordinator');
const projectLease = require('../../runtime/scale/project-lease');
const { memoryControl } = require('../helpers/memory-control');

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const tags = (n) => Object.fromEntries(Array.from({ length: n }, (v, i) => [`t${i}`, { id: `t${i}` }]));

describe('Scaled mode shards (spec 021 TASK-022)', () => {
    it('a gateway device belongs to its gateway shard, others to their own; weight = tags', () => {
        const defs = {
            0: { id: '0', tags: tags(2) },
            a: { id: 'a', tags: tags(10) },
            b: { id: 'b', gateway: 'g1', tags: tags(5) },
            c: { id: 'c', gateway: 'g1', tags: tags(7) },
            e: { id: 'e', tags: {} }
        };
        const result = shards.shardsOf(defs);
        assert.deepEqual(Array.from(result.keys()).sort(), ['d:0', 'd:a', 'd:e', 'gw:g1']);
        assert.deepEqual(result.get('gw:g1'), { weight: 12, devices: ['b', 'c'] });
        assert.equal(result.get('d:e').weight, 1, 'min 1');
    });

    describe('worker', () => {
        let clock, control, running, overlaps, workers;
        const defs = { a: { id: 'a', tags: tags(3) }, b: { id: 'b', gateway: 'g', tags: tags(3) } };

        // simulated devices: who runs each device; a second runner is an overlap (AC-12)
        function worker(node) {
            const w = shards.createWorker({
                control, node, config: { shardLeaseSeconds: 15 }, logger: quiet,
                projectId: () => 1, definitions: () => defs, clock: () => clock.now,
                intervalMs: 1e9, fenceCheckMs: 1e9,
                onStart: async (pid, shard, ids) => ids.forEach(id => {
                    if (running.has(id) && running.get(id) !== node) {
                        overlaps.push(id);
                    }
                    running.set(id, node);
                }),
                onStop: async (pid, shard, ids) => ids.forEach(id => {
                    if (running.get(id) === node) {
                        running.delete(id);
                    }
                })
            });
            workers.push(w);
            return w;
        }

        beforeEach(() => {
            clock = { now: 1000000 };
            control = memoryControl(clock);
            running = new Map();
            overlaps = [];
            workers = [];
        });
        afterEach(async () => {
            control.failing = false;
            control.failingFor.clear();
            for (const w of workers) {
                await w.stop();
            }
        });

        it('claims the assigned shards, starts their devices, releases what moved away', async () => {
            const w1 = worker('w1');
            const w2 = worker('w2');
            await control.saveAssignments([
                { projectId: 1, shard: 'd:a', target: 'w1', weight: 3, moved: true },
                { projectId: 1, shard: 'gw:g', target: 'w2', weight: 3, moved: true }
            ]);
            w1.start();
            w2.start();
            await w1.tick();
            await w2.tick();
            assert.deepEqual(Object.fromEntries(running), { a: 'w1', b: 'w2' });
            assert.equal(w1.owns(1, 'a'), true);
            assert.equal(w1.owns(1, 'b'), false);
            assert.equal(w1.epochOf(1, 'a'), 1);
            // the coordinator moves d:a to w2: w1 releases first, w2 claims at its next round
            await control.saveAssignments([{ projectId: 1, shard: 'd:a', target: 'w2', weight: 3, moved: true }]);
            await w2.tick();
            assert.equal(running.get('a'), 'w1', 'w1 still holds it: not claimed');
            await w1.tick();
            assert.equal(running.has('a'), false);
            await w2.tick();
            assert.equal(running.get('a'), 'w2');
            assert.equal(w2.epochOf(1, 'a'), 2);
            assert.deepEqual(overlaps, []);
        });

        it('AC-12: a worker that cannot renew stops its shards before the lease expires; never two owners', async () => {
            const w1 = worker('w1');
            const w2 = worker('w2');
            await control.saveAssignments([{ projectId: 1, shard: 'd:a', target: 'w1', weight: 3, moved: true }]);
            w1.start();
            w2.start();
            await w1.tick();
            assert.equal(running.get('a'), 'w1');
            // the store is unreachable for w1; the coordinator gives the shard to w2
            control.failingFor.add('w1');
            await control.saveAssignments([{ projectId: 1, shard: 'd:a', target: 'w2', weight: 3, moved: true }]);
            for (let t = 0; t < 20; t++) {
                clock.now += 1000;
                await w1.tick();
                w1.fence();
                await w2.tick();
                assert.deepEqual(overlaps, [], `second at ${t + 1}`);
                if (running.get('a') === 'w2') {
                    break;
                }
            }
            assert.equal(running.get('a'), 'w2', 'taken over after the lease time');
            assert.deepEqual(w1.held(), []);
        });

        it('syncDevices: a device added to a held gateway shard is reported', async () => {
            const w1 = worker('w1');
            await control.saveAssignments([{ projectId: 1, shard: 'gw:g', target: 'w1', weight: 3, moved: true }]);
            w1.start();
            await w1.tick();
            defs.c = { id: 'c', gateway: 'g', tags: tags(1) };
            try {
                assert.deepEqual(w1.syncDevices(), [{ projectId: 1, shard: 'gw:g', added: ['c'], removed: [] }]);
                assert.equal(w1.owns(1, 'c'), true);
            } finally {
                delete defs.c;
            }
        });
    });
});

describe('Scaled mode coordinator (spec 021 TASK-023)', () => {
    const shardList = (weights) => Object.entries(weights).map(([shard, weight]) => ({ projectId: 1, shard, weight }));
    const loads = (result) => Object.fromEntries(result.load);

    it('assigns every shard, heaviest first to the least loaded worker, within ±20 %', () => {
        const result = coordinator.plan({
            workers: ['w1', 'w2', 'w3'],
            shards: shardList({ a: 500, b: 400, c: 300, d: 300, e: 200, f: 100, g: 100, h: 100 }),
            assignments: []
        });
        assert.equal(result.rows.length, 8);
        const l = Object.values(loads(result));
        const avg = 2000 / 3;
        assert.ok(Math.max(...l) - Math.min(...l) <= 0.2 * avg, `spread ${l}`);
    });

    it('AC-12: 4 workers and 100 devices within ±20 % each; a fifth worker gets devices until the spread is even', () => {
        const weights = {};
        for (let i = 0; i < 100; i++) {
            weights[`d:${i}`] = 20 + (i * 37) % 180;
        }
        const total = Object.values(weights).reduce((a, b) => a + b, 0);
        const shards = shardList(weights);
        const withinTolerance = (load, workers) => workers.every(w => Math.abs((load.get(w) || 0) - total / workers.length) <= 0.2 * total / workers.length);
        const toRows = (assignment, age) => Array.from(assignment.entries()).map(([k, target]) => {
            const shard = k.slice(k.indexOf('|') + 1);
            return { projectId: 1, shard, target, weight: weights[shard], ageSec: age(shard) };
        });

        const four = ['w1', 'w2', 'w3', 'w4'];
        let result = coordinator.plan({ workers: four, shards, assignments: [] });
        assert.equal(result.assignment.size, 100);
        assert.ok(Array.from(result.assignment.values()).every(t => four.includes(t)));
        assert.ok(withinTolerance(result.load, four), `spread ${Array.from(result.load.values())}`);

        // a fifth worker joins; every round moves at most MAX_MOVES shards, and a moved shard is young for 60 s
        const five = four.concat('w5');
        let rows = toRows(result.assignment, () => 1000);
        let rounds = 0;
        do {
            result = coordinator.plan({ workers: five, shards, assignments: rows, minIntervalSec: 60 });
            const movedNow = new Set(result.rows.filter(r => r.moved).map(r => r.shard));
            rows = toRows(result.assignment, (shard) => movedNow.has(shard) ? 0 : 1000);
            rounds++;
        } while (result.moves > 0 && rounds < 20);
        assert.ok((result.load.get('w5') || 0) > 0);
        assert.ok(withinTolerance(result.load, five), `spread ${Array.from(result.load.values())}`);
        assert.equal(result.assignment.size, 100);
    });

    it('keeps a balanced assignment (no move)', () => {
        const assignments = [
            { projectId: 1, shard: 'a', target: 'w1', weight: 100, ageSec: 1000 },
            { projectId: 1, shard: 'b', target: 'w2', weight: 100, ageSec: 1000 }
        ];
        const result = coordinator.plan({ workers: ['w1', 'w2'], shards: shardList({ a: 100, b: 100 }), assignments });
        assert.deepEqual(result.rows, []);
        assert.equal(result.moves, 0);
    });

    it("a dead worker's shards are reassigned at once, whatever their age", () => {
        const assignments = [
            { projectId: 1, shard: 'a', target: 'w1', weight: 100, ageSec: 0 },
            { projectId: 1, shard: 'b', target: 'dead', weight: 100, ageSec: 0 }
        ];
        const result = coordinator.plan({ workers: ['w1', 'w2'], shards: shardList({ a: 100, b: 100 }), assignments, minIntervalSec: 60 });
        assert.deepEqual(result.rows, [{ projectId: 1, shard: 'b', target: 'w2', weight: 100, moved: true }]);
    });

    it('a new worker gets shards only from those not moved for rebalanceMinIntervalSec, fewest moves', () => {
        const shardsNow = shardList({ a: 100, b: 100, c: 100, d: 100 });
        const young = shardsNow.map((s, i) => ({ projectId: 1, shard: s.shard, target: i < 2 ? 'w1' : 'w2', weight: 100, ageSec: 10 }));
        assert.equal(coordinator.plan({ workers: ['w1', 'w2', 'w3'], shards: shardsNow, assignments: young, minIntervalSec: 60 }).moves, 0);
        const old = young.map(a => Object.assign({}, a, { ageSec: 120 }));
        const result = coordinator.plan({ workers: ['w1', 'w2', 'w3'], shards: shardsNow, assignments: old, minIntervalSec: 60 });
        // 200/200/0 → 100/200/100: a second move (100 from w2) would not lower the gap, so it is not made
        assert.equal(result.moves, 1);
        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].target, 'w3');
    });

    it('drops the assignment of a removed shard', () => {
        const result = coordinator.plan({
            workers: ['w1'], shards: shardList({ a: 1 }),
            assignments: [{ projectId: 1, shard: 'a', target: 'w1', weight: 1, ageSec: 5 }, { projectId: 1, shard: 'gone', target: 'w1', weight: 1, ageSec: 5 }]
        });
        assert.deepEqual(result.removed, [{ projectId: 1, shard: 'gone' }]);
    });

    it('one coordinator at a time writes the assignment', async () => {
        const control = memoryControl();
        const now = Date.now();
        await control.heartbeat({ node: 'w1', role: 'worker', startedAt: now });
        await control.heartbeat({ node: 'w2', role: 'both', startedAt: now });
        await control.heartbeat({ node: 'f1', role: 'front', startedAt: now });
        const make = (node) => coordinator.create({
            control, node, logger: quiet, intervalMs: 1e9,
            config: { shardLeaseSeconds: 15, rebalanceMinIntervalSec: 60, heartbeatMs: 2000 },
            shards: () => shardList({ a: 10, b: 10 })
        });
        const c1 = make('w1');
        const c2 = make('w2');
        c1.start();
        c2.start();
        await c1.tick();
        await c2.tick();
        try {
            assert.deepEqual([c1.isActive(), c2.isActive()], [true, false]);
            const targets = (await control.assignments()).map(a => a.target).sort();
            assert.deepEqual(targets, ['w1', 'w2'], 'fronts get no shard');
        } finally {
            await c1.stop();
            await c2.stop();
        }
    });
});

describe('Scaled mode project lease (spec 021 TASK-024)', () => {
    it('AC-17: one worker runs the project managers; on failure another takes over after the lease time', async () => {
        const clock = { now: 1000000 };
        const control = memoryControl(clock);
        const runningOn = [];
        const make = (node) => projectLease.create({
            control, node, config: { shardLeaseSeconds: 15 }, logger: quiet, projectId: () => 1,
            clock: () => clock.now, intervalMs: 1e9,
            onAcquire: async () => runningOn.push(node),
            onLose: async () => runningOn.splice(runningOn.indexOf(node), 1)
        });
        const a = make('w1');
        const b = make('w2');
        a.start();
        b.start();
        await a.tick();
        await b.tick();
        try {
            assert.deepEqual(runningOn, ['w1']);
            assert.equal(b.owner(), 'w1');
            control.failingFor.add('w1');
            for (let t = 0; t < 20 && !runningOn.includes('w2'); t++) {
                clock.now += 1000;
                await a.tick();
                a.fence();
                await b.tick();
                assert.ok(runningOn.length <= 1, `two project workers at ${t + 1}`);
            }
            assert.deepEqual(runningOn, ['w2']);
        } finally {
            control.failingFor.clear();
            await a.stop();
            await b.stop();
        }
    });
});
