/**
 * DAQ write queue (docs/specs/021-horizontal-scaling, design §2.4): the drivers decide which samples to
 * store (device-utils.tagDaqToSave) and hand them to add(); the queue keeps a copy and writes them in
 * batches through the node's addDaqBatch(entries), or addDaqValues per entry for a node without it.
 *  - bounded: beyond maxSamples the oldest entries are dropped, counted (metrics daq.dropped) and logged
 *    at most once a minute;
 *  - flushed every flushMs, or at once when batchSize samples are queued; one flush at a time;
 *  - add() never waits: live values, alarms and scripts never wait for the history;
 *  - a failed batch is put back at the front and retried at the next flush.
 */

'use strict';

const DROP_LOG_INTERVAL = 60000;

/**
 * @param {*} options { node, settings, logger, metrics, now }
 */
function DaqQueue(options) {
    const node = options.node;
    const logger = options.logger;
    const metrics = options.metrics || null;
    const now = options.now || Date.now;
    const config = Object.assign({ maxSamples: 100000, flushMs: 500, batchSize: 5000 },
        (options.settings && options.settings.daqQueue) || {});
    var entries = [];
    var size = 0;                   // queued samples
    var dropped = 0;                // since the last log
    var lastDropLog = -Infinity;
    var flushing = null;
    var timer = null;
    var closed = false;

    function _gauge(delta) {
        if (metrics && delta) {
            metrics.gauge('daq.queued').add(delta);
        }
    }

    function _schedule() {
        if (!timer && !closed) {
            timer = setTimeout(() => {
                timer = null;
                this_.flush();
            }, config.flushMs);
            if (timer.unref) {
                timer.unref();
            }
        }
    }

    function _drop() {
        while (size > config.maxSamples && entries.length) {
            const entry = entries.shift();
            size -= entry.count;
            dropped += entry.count;
            _gauge(-entry.count);
            if (metrics) {
                metrics.counter('daq.dropped').inc(entry.count);
            }
        }
        if (dropped && now() - lastDropLog >= DROP_LOG_INTERVAL) {
            logger && logger.warn(`daqstorage: history queue full (${config.maxSamples} samples), ${dropped} oldest samples dropped`);
            lastDropLog = now();
            dropped = 0;
        }
    }

    const this_ = this;

    /**
     * Queue the samples of one call of a driver (same arguments as addDaqValues)
     */
    this.add = function (tags, deviceName, deviceId) {
        if (closed || !tags) {
            return;
        }
        const copy = {};
        let count = 0;
        for (const tagid in tags) {
            const tag = tags[tagid];
            if (!tag || !tag.daq || !(tag.daq.enabled || tag.daq.restored)) {
                continue;
            }
            copy[tagid] = Object.assign({}, tag, { daq: Object.assign({}, tag.daq) });
            count++;
        }
        if (!count) {
            return;
        }
        entries.push({ tags: copy, deviceName: deviceName, deviceId: deviceId, ts: now(), count: count });
        size += count;
        _gauge(count);
        _drop();
        if (size >= config.batchSize) {
            this_.flush();
        } else {
            _schedule();
        }
    };

    /**
     * Write the queued samples, up to batchSize per call to the node, until the queue is empty
     * or a write fails. Resolves when done; never rejects.
     */
    this.flush = function () {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        if (flushing) {
            return flushing.then(() => (size ? this_.flush() : undefined));
        }
        flushing = (async () => {
            while (entries.length) {
                const batch = [];
                let count = 0;
                while (entries.length && (count === 0 || count + entries[0].count <= config.batchSize)) {
                    const entry = entries.shift();
                    batch.push(entry);
                    count += entry.count;
                }
                size -= count;
                _gauge(-count);
                const started = now();
                try {
                    await _write(batch);
                    if (metrics) {
                        metrics.counter('daq.written').inc(count);
                        metrics.histogram('daq.flushMs').record(now() - started);
                    }
                } catch (err) {
                    // back at the front, retried at the next flush (the bound still applies)
                    entries.unshift(...batch);
                    size += count;
                    _gauge(count);
                    _drop();
                    logger && logger.error(`daqstorage: history write failed, ${count} samples kept for retry: ${err && err.message || err}`);
                    break;
                }
            }
        })().finally(() => {
            flushing = null;
            if (entries.length) {
                _schedule();
            }
        });
        return flushing;
    };

    async function _write(batch) {
        if (typeof node.addDaqBatch === 'function') {
            await node.addDaqBatch(batch);
            return;
        }
        for (const entry of batch) {
            await node.addDaqValues(entry.tags, entry.deviceName, entry.deviceId);
        }
    }

    /**
     * Final flush (device or runtime stop); later add() calls are ignored
     */
    this.close = async function () {
        await this_.flush();
        closed = true;
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        _gauge(-size);
        entries = [];
        size = 0;
    };

    this.size = () => size;
}

module.exports = {
    create: (options) => new DaqQueue(options)
};
