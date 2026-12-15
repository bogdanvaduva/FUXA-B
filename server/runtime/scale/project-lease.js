/**
 * Project lease of the scaled mode (docs/specs/021-horizontal-scaling, design §5.4, FR-25, AC-17): one worker
 * runs the alarms, notifications, scripts and scheduler of a project. The workers claim the lease
 * (fuxa_ha_lease, one row per project) every shardLeaseSeconds / 3; the holder renews it, and stops the
 * managers before the lease can expire when the store cannot be reached (fencing), so another worker takes
 * over after the lease time and two workers never run them together. The scheduler records the slot it ran
 * (spec 021 stage 4, claimSchedulerSlot), so the takeover never runs a slot twice.
 */

'use strict';

const FENCE_MARGIN_MS = 2000;

/**
 * @param {*} options {
 *   control, node, config: { shardLeaseSeconds }, logger,
 *   projectId: () => id,
 *   onAcquire: async (projectId), onLose: async (projectId, reason),
 *   clock: () => ms (monotonic), intervalMs
 * }
 */
function create(options) {
    const control = options.control;
    const seconds = options.config.shardLeaseSeconds;
    const clock = options.clock || (() => require('perf_hooks').performance.now());
    const intervalMs = options.intervalMs || Math.max(500, Math.round(seconds * 1000 / 3));
    var holding = null;             // project id held
    var renewedAt = null;
    var owner = null;               // last known holder
    var timer = null;
    var fenceTimer = null;
    var running = false;
    var ticking = null;
    var failure = null;
    var changing = Promise.resolve();

    function start() {
        if (running) {
            return;
        }
        running = true;
        const loop = () => {
            timer = setTimeout(() => tick().finally(() => running && loop()), intervalMs);
            timer.unref && timer.unref();
        };
        tick().finally(() => running && loop());
        fenceTimer = setInterval(fence, 500);
        fenceTimer.unref && fenceTimer.unref();
    }

    function tick() {
        if (ticking) {
            return ticking;
        }
        ticking = _tick().catch(err => {
            const message = err && err.message || String(err);
            if (failure !== message) {
                failure = message;
                options.logger && options.logger.warn(`scale: project lease: ${message}`);
            }
        }).finally(() => { ticking = null; });
        return ticking;
    }

    async function _tick() {
        if (!running) {
            return;
        }
        const pid = Number(options.projectId());
        if (holding !== null && holding !== pid) {
            await _lose('project changed');
        }
        const t0 = clock();
        const result = await control.claimProject(pid, options.node, seconds);
        failure = null;
        owner = result.owner;
        if (result.mine) {
            renewedAt = t0;
            if (holding === null && running) {
                holding = pid;
                options.logger && options.logger.info(`scale: this node runs the alarms, scripts and scheduler of project ${pid}`);
                await _change(() => options.onAcquire(pid));
            }
        } else if (holding !== null) {
            await _lose('taken by ' + result.owner);
        }
    }

    function fence() {
        if (!running || holding === null || renewedAt === null) {
            return;
        }
        if (clock() - renewedAt > seconds * 1000 - FENCE_MARGIN_MS) {
            options.logger && options.logger.error(`scale: project lease not renewed for ${Math.round((clock() - renewedAt) / 1000)} s, ` +
                'the alarms, scripts and scheduler are stopped');
            _lose('fenced');
        }
    }

    function _lose(reason) {
        const pid = holding;
        if (pid === null) {
            return changing;
        }
        holding = null;
        renewedAt = null;
        return _change(() => options.onLose(pid, reason));
    }

    function _change(fn) {
        changing = changing.then(fn).catch(err => {
            options.logger && options.logger.error(`scale: project managers: ${err && err.message || err}`);
        });
        return changing;
    }

    async function stop() {
        running = false;
        clearTimeout(timer);
        clearInterval(fenceTimer);
        timer = fenceTimer = null;
        if (ticking) {
            await ticking.catch(() => {});
        }
        const pid = holding;
        await _lose('stopped');
        if (pid !== null) {
            await control.releaseProject(pid, options.node).catch(() => {});
        }
    }

    return {
        start, stop, tick, fence,
        isHolder: () => holding !== null,
        holding: () => holding,
        owner: () => owner
    };
}

module.exports = { create };
