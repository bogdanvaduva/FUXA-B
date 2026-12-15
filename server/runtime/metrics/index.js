/**
 * Metrics of this server process (docs/specs/021-horizontal-scaling, design §2.1):
 * counters (total and rate over the last window), gauges, histograms (percentiles over the last
 * window) and the event-loop delay. Read by GET /api/scale/health and the load test.
 */

'use strict';

const os = require('os');
const { monitorEventLoopDelay } = require('perf_hooks');

const WINDOW_MS = 10000;

// histogram buckets: upper bounds in ms, roughly logarithmic from 1 ms to 60 s
const BUCKETS = (() => {
    const list = [];
    for (let b = 1; b < 60000; b = Math.ceil(b * 1.25)) {
        list.push(b);
    }
    list.push(60000, Infinity);
    return list;
})();

function _bucketOf(ms) {
    let lo = 0, hi = BUCKETS.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ms <= BUCKETS[mid]) {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    return lo;
}

function Counter(now) {
    var total = 0;
    var windowStart = now();
    var windowCount = 0;
    var lastRate = 0;
    function roll() {
        const t = now();
        if (t - windowStart >= WINDOW_MS) {
            lastRate = windowCount * 1000 / (t - windowStart);
            windowStart = t;
            windowCount = 0;
        }
    }
    this.inc = function (n) {
        n = (n === undefined) ? 1 : n;
        roll();
        total += n;
        windowCount += n;
    };
    this.total = () => total;
    /** rate per second of the last complete window (the current one while the first is running) */
    this.rate = function () {
        roll();
        const t = now();
        if (lastRate === 0 && total === windowCount && t > windowStart) {
            return windowCount * 1000 / Math.max(t - windowStart, 1);
        }
        return lastRate;
    };
}

function Gauge() {
    var value = 0;
    this.set = function (v) { value = v; };
    this.add = function (n) { value += n; };
    this.value = () => value;
}

function Histogram(now) {
    var current = new Array(BUCKETS.length).fill(0);
    var currentCount = 0;
    var last = null;
    var windowStart = now();
    function roll() {
        const t = now();
        if (t - windowStart >= WINDOW_MS) {
            last = { counts: current, count: currentCount };
            current = new Array(BUCKETS.length).fill(0);
            currentCount = 0;
            windowStart = t;
        }
    }
    this.record = function (ms) {
        roll();
        if (typeof ms !== 'number' || !isFinite(ms)) {
            return;
        }
        current[_bucketOf(Math.max(ms, 0))]++;
        currentCount++;
    };
    /** { p50, p95, p99, count } of the last complete window, merged with the current one */
    this.percentiles = function () {
        roll();
        const counts = current.slice();
        let count = currentCount;
        if (last) {
            for (let i = 0; i < counts.length; i++) {
                counts[i] += last.counts[i];
            }
            count += last.count;
        }
        const at = (q) => {
            if (!count) {
                return 0;
            }
            const target = Math.ceil(q * count);
            let acc = 0;
            for (let i = 0; i < counts.length; i++) {
                acc += counts[i];
                if (acc >= target) {
                    return BUCKETS[i] === Infinity ? BUCKETS[i - 1] : BUCKETS[i];
                }
            }
            return 0;
        };
        return { p50: at(0.5), p95: at(0.95), p99: at(0.99), count: count };
    };
}

/**
 * @param {*} options { now: () => ms (tests), node, role, eventLoop: false to skip the monitor }
 */
function Metrics(options) {
    options = options || {};
    const now = options.now || Date.now;
    const counters = new Map();
    const gauges = new Map();
    const histograms = new Map();
    const startedAt = now();
    var identity = { node: options.node || '', role: options.role || 'server' };
    var loop = null;
    var loopReset = now();
    var loopLast = { p50: 0, p99: 0 };
    if (options.eventLoop !== false) {
        loop = monitorEventLoopDelay({ resolution: 20 });
        loop.enable();
        if (loop.unref) {
            loop.unref();
        }
    }

    this.counter = function (name) {
        if (!counters.has(name)) {
            counters.set(name, new Counter(now));
        }
        return counters.get(name);
    };
    this.gauge = function (name) {
        if (!gauges.has(name)) {
            gauges.set(name, new Gauge());
        }
        return gauges.get(name);
    };
    this.histogram = function (name) {
        if (!histograms.has(name)) {
            histograms.set(name, new Histogram(now));
        }
        return histograms.get(name);
    };
    this.setIdentity = function (node, role) {
        identity = { node: node || identity.node, role: role || identity.role };
    };

    function _eventLoop() {
        if (!loop) {
            return { p50: 0, p99: 0 };
        }
        const current = {
            p50: Math.round(loop.percentile(50) / 1e5) / 10,        // ns -> ms, one decimal
            p99: Math.round(loop.percentile(99) / 1e5) / 10
        };
        if (now() - loopReset >= WINDOW_MS) {
            loopLast = current;
            loop.reset();
            loopReset = now();
            return loopLast;
        }
        return { p50: Math.max(current.p50, loopLast.p50), p99: Math.max(current.p99, loopLast.p99) };
    }

    const rate = (name) => Math.round(this.counter(name).rate() * 10) / 10;

    /** design §2.1 */
    this.snapshot = function () {
        const mem = process.memoryUsage();
        const snap = {
            node: identity.node || `${os.hostname()}:${process.pid}`,
            role: identity.role,
            uptimeSec: Math.round((now() - startedAt) / 1000),
            eventLoop: _eventLoop(),
            memory: { rss: mem.rss, heapUsed: mem.heapUsed },
            values: {
                inPerSec: rate('values.in'),
                outPerSec: rate('values.out'),
                delayMs: _pct(this.histogram('values.delayMs'))
            },
            sockets: this.gauge('sockets').value(),
            daq: {
                queued: this.gauge('daq.queued').value(),
                droppedTotal: this.counter('daq.dropped').total(),
                writtenPerSec: rate('daq.written'),
                flushMs: _pct(this.histogram('daq.flushMs'))
            },
            alarms: { checkedPerSec: rate('alarms.checked') }
        };
        if (gauges.has('bus.connected')) {
            snap.bus = { connected: this.gauge('bus.connected').value() === 1, lagMs: this.gauge('bus.lagMs').value() };
        }
        if (gauges.has('shards')) {
            snap.shards = this.gauge('shards').value();
        }
        return snap;
    };

    this.close = function () {
        if (loop) {
            loop.disable();
            loop = null;
        }
    };
}

function _pct(histogram) {
    const p = histogram.percentiles();
    return { p50: p.p50, p95: p.p95, p99: p.p99 };
}

// the instance of this process; create() for tests
const instance = new Metrics();
module.exports = instance;
module.exports.create = (options) => new Metrics(options);
module.exports.WINDOW_MS = WINDOW_MS;
