/**
 * Coordinator of the scaled mode (docs/specs/021-horizontal-scaling, design §5.3, FR-18, FR-20): one worker,
 * the holder of the shard 'coordinator' (project 0), assigns the shards of the running projects to the alive
 * workers every 5 s. A shard of a dead worker is assigned again at once; the load (tags) is spread within
 * ±20 % with the fewest moves, and a shard is not moved more often than rebalanceMinIntervalSec.
 */

'use strict';

const COORDINATOR_SHARD = 'coordinator';
const MAX_MOVES = 10;
const TOLERANCE = 0.2;

/**
 * The new assignment (pure)
 * @param {*} input {
 *   workers: [node] (alive workers),
 *   shards: [{ projectId, shard, weight }] (the shards that exist),
 *   assignments: [{ projectId, shard, target, weight, ageSec }] (current rows),
 *   minIntervalSec, maxMoves, tolerance
 * }
 * @returns { rows: [{ projectId, shard, target, weight, moved }] (changed rows), removed: [{ projectId, shard }],
 *            moves (rebalance moves), assignment: Map<key, target> }
 */
function plan(input) {
    const workers = Array.from(new Set(input.workers || [])).sort();
    const minIntervalSec = input.minIntervalSec === undefined ? 60 : input.minIntervalSec;
    const maxMoves = input.maxMoves === undefined ? MAX_MOVES : input.maxMoves;
    const tolerance = input.tolerance === undefined ? TOLERANCE : input.tolerance;
    const key = (item) => `${Number(item.projectId)}|${item.shard}`;
    const current = new Map((input.assignments || []).map(a => [key(a), a]));
    const exists = new Map((input.shards || []).map(s => [key(s), s]));
    const alive = new Set(workers);

    const removed = [];
    current.forEach((a, k) => {
        if (!exists.has(k)) {
            removed.push({ projectId: Number(a.projectId), shard: a.shard });
        }
    });

    // the state being built: key -> { projectId, shard, weight, target, ageSec, moved, changed }
    const state = new Map();
    const load = new Map(workers.map(w => [w, 0]));
    exists.forEach((s, k) => {
        const a = current.get(k);
        const target = a && a.target && alive.has(a.target) ? a.target : null;
        const item = {
            projectId: Number(s.projectId), shard: s.shard, weight: Math.max(1, Math.round(s.weight || 1)),
            target: target, ageSec: a ? Number(a.ageSec) || 0 : 0,
            moved: !!(a && a.target !== target),
            changed: !a || a.target !== target || Number(a.weight) !== Math.max(1, Math.round(s.weight || 1))
        };
        state.set(k, item);
        if (target) {
            load.set(target, load.get(target) + item.weight);
        }
    });

    const leastLoaded = () => {
        let best = null;
        load.forEach((value, worker) => {
            if (best === null || value < load.get(best) || (value === load.get(best) && worker < best)) {
                best = worker;
            }
        });
        return best;
    };

    // unassigned shards, heaviest first, to the least loaded worker
    if (workers.length) {
        Array.from(state.values()).filter(item => !item.target)
            .sort((a, b) => b.weight - a.weight || a.shard.localeCompare(b.shard))
            .forEach(item => {
                const worker = leastLoaded();
                item.target = worker;
                item.moved = true;
                item.changed = true;
                load.set(worker, load.get(worker) + item.weight);
            });
    }

    // rebalance: from the most to the least loaded worker, while the spread is over the tolerance
    let moves = 0;
    if (workers.length > 1) {
        const total = Array.from(load.values()).reduce((sum, v) => sum + v, 0);
        const avg = total / workers.length;
        while (moves < maxMoves) {
            let max = null;
            let min = null;
            load.forEach((value, worker) => {
                if (max === null || value > load.get(max)) {
                    max = worker;
                }
                if (min === null || value < load.get(min)) {
                    min = worker;
                }
            });
            const gap = load.get(max) - load.get(min);
            if (gap <= tolerance * avg) {
                break;
            }
            const candidate = Array.from(state.values())
                .filter(item => item.target === max && item.weight < gap && !item.moved && item.ageSec >= minIntervalSec)
                .sort((a, b) => b.weight - a.weight || a.shard.localeCompare(b.shard))[0];
            if (!candidate) {
                break;
            }
            candidate.target = min;
            candidate.moved = true;
            candidate.changed = true;
            load.set(max, load.get(max) - candidate.weight);
            load.set(min, load.get(min) + candidate.weight);
            moves++;
        }
    }

    const rows = [];
    const assignment = new Map();
    state.forEach((item, k) => {
        assignment.set(k, item.target);
        if (item.changed) {
            rows.push({ projectId: item.projectId, shard: item.shard, target: item.target, weight: item.weight, moved: item.moved });
        }
    });
    return { rows, removed, moves, assignment, load };
}

/**
 * The coordinator loop on a worker
 * @param {*} options {
 *   control, node, config: { shardLeaseSeconds, rebalanceMinIntervalSec, heartbeatMs },
 *   shards: () => [{ projectId, shard, weight }], logger, intervalMs (5000)
 * }
 */
function create(options) {
    const control = options.control;
    const cfg = options.config;
    var timer = null;
    var running = false;
    var active = false;
    var ticking = null;
    var failure = null;
    var lastSettingsKey = null;

    function start() {
        if (running) {
            return;
        }
        running = true;
        const loop = () => {
            timer = setTimeout(() => tick().finally(() => running && loop()), options.intervalMs || 5000);
            timer.unref && timer.unref();
        };
        tick().finally(() => running && loop());
    }

    function tick() {
        if (ticking) {
            return ticking;
        }
        ticking = _tick().catch(err => {
            const message = err && err.message || String(err);
            if (failure !== message) {
                failure = message;
                options.logger && options.logger.warn(`scale: coordinator: ${message}`);
            }
        }).finally(() => { ticking = null; });
        return ticking;
    }

    async function _tick() {
        if (!running) {
            return;
        }
        const epoch = await control.claimShard(0, COORDINATOR_SHARD, options.node, cfg.shardLeaseSeconds);
        const was = active;
        active = epoch !== null;
        if (active !== was) {
            options.logger && options.logger.info(`scale: ${active ? 'this node is' : 'this node is no longer'} the coordinator`);
        }
        failure = null;
        if (!active) {
            return;
        }
        const aliveSeconds = 3 * (cfg.heartbeatMs || 2000) / 1000;
        const nodes = await control.nodes(aliveSeconds);
        const workers = nodes.filter(n => n.alive && (n.role === 'worker' || n.role === 'both')).map(n => n.node);
        const result = plan({
            workers: workers,
            shards: options.shards(),
            assignments: (await control.assignments()).filter(a => a.shard !== COORDINATOR_SHARD),
            minIntervalSec: cfg.rebalanceMinIntervalSec
        });
        if (result.rows.length) {
            await control.saveAssignments(result.rows);
        }
        if (result.removed.length) {
            await control.deleteShards(result.removed);
        }
        if (result.rows.length || result.removed.length) {
            options.logger && options.logger.info(`scale: shards assigned (${result.rows.length} changed, ${result.moves} moved, ` +
                `${result.removed.length} removed) over ${workers.length} worker(s)`);
        }
        _checkSettings(nodes);
        await control.deleteStaleNodes();
    }

    function _checkSettings(nodes) {
        const mine = nodes.find(n => n.node === options.node);
        if (!mine) {
            return;
        }
        const differ = nodes.filter(n => n.alive && n.settingsKey !== mine.settingsKey).map(n => n.node).sort().join(', ');
        if (differ !== lastSettingsKey) {
            lastSettingsKey = differ;
            if (differ) {
                options.logger && options.logger.warn(`scale: the shared settings of ${differ} differ from the coordinator's`);
            }
        }
    }

    async function stop() {
        running = false;
        clearTimeout(timer);
        timer = null;
        if (ticking) {
            await ticking.catch(() => {});
        }
        if (active) {
            active = false;
            await control.releaseShard(0, COORDINATOR_SHARD, options.node).catch(() => {});
        }
    }

    return { start, stop, tick, isActive: () => active };
}

module.exports = { plan, create, COORDINATOR_SHARD };
