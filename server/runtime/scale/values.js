/**
 * Live values in scaled mode (docs/specs/021-horizontal-scaling, design §4.3, FR-11, FR-15):
 *  - publisher (worker): the values of a device change go to the project's values stream;
 *  - front: per running project, the last values are loaded, then the stream is followed; each batch
 *    updates the value cache and goes to the value dispatcher. While the bus is down the devices are
 *    shown disconnected and the cached values bad; when it is back the cache is loaded again.
 */

'use strict';

const BAD_BUS = 'bad-bus';

/**
 * @param {*} options { bus, logger, metrics, epochOf: (projectId, deviceId) => epoch }
 */
function createPublisher(options) {
    const bus = options.bus;
    const logger = options.logger;
    const metrics = options.metrics || null;
    var failing = false;

    /**
     * @param {*} projectId
     * @param {*} event { id: deviceId, values: { tagId: { id, value, timestamp, quality } } }
     */
    function publish(projectId, event) {
        if (!event || !event.values) {
            return Promise.resolve(null);
        }
        const epoch = options.epochOf ? options.epochOf(projectId, event.id) : 0;
        return bus.publishValues(projectId, event.id, event.values, epoch).then((id) => {
            if (failing) {
                failing = false;
                logger && logger.info('scale: values are published again');
            }
            return id;
        }, (err) => {
            // live values are not kept: the history is written by the worker itself
            if (metrics) {
                metrics.counter('bus.values.dropped').inc(Object.keys(event.values).length);
            }
            if (!failing) {
                failing = true;
                logger && logger.warn(`scale: values not published (${err && err.code || err && err.message || err}), dropped until the bus is back`);
            }
            return null;
        });
    }

    return { publish };
}

/**
 * @param {*} options {
 *   bus, logger, metrics,
 *   dispatch: (projectId, event) => void        // { id: deviceId, values: { tagId: tag } } to the views
 *   emitStatus: (projectId, deviceId, status) => void
 *   devicesOf: (projectId) => [deviceId]          // devices of the project definition (status on outage)
 * }
 */
function createFront(options) {
    const bus = options.bus;
    const logger = options.logger;
    const followed = new Map();     // projectId -> { cache: Map<tagId, entry>, reader, generation }
    var down = !bus.connected;

    bus.on('down', _onDown);
    bus.on('up', _onUp);

    /**
     * Follow the values of a project: load the last values, then read the stream from where they were taken
     */
    async function follow(projectId) {
        projectId = Number(projectId);
        if (followed.has(projectId)) {
            return;
        }
        const state = { cache: new Map(), reader: null, generation: 0 };
        followed.set(projectId, state);
        await _load(projectId, state);
    }

    async function _load(projectId, state) {
        const generation = ++state.generation;
        if (state.reader) {
            state.reader.stop();
            state.reader = null;
        }
        let last;
        try {
            last = await bus.loadLast(projectId);
        } catch (err) {
            // the bus is down: _onUp loads again
            logger && logger.warn(`scale: last values of project ${projectId} not loaded: ${err && err.code || err && err.message || err}`);
            return;
        }
        if (generation !== state.generation || followed.get(projectId) !== state) {
            return;
        }
        // the views get the loaded values as a change (a view that connected meanwhile sees them)
        const byDevice = new Map();
        for (const [tagId, entry] of last.values) {
            state.cache.set(tagId, entry);
            let values = byDevice.get(entry.deviceId);
            if (!values) {
                values = {};
                byDevice.set(entry.deviceId, values);
            }
            values[tagId] = _tag(tagId, entry);
        }
        byDevice.forEach((values, deviceId) => _dispatch(projectId, { id: deviceId, values }));
        state.reader = bus.readValues(projectId, last.lastId, (batch) => _onBatch(projectId, state, generation, batch));
        await state.reader.ready;
    }

    function _onBatch(projectId, state, generation, batch) {
        if (generation !== state.generation) {
            return;
        }
        const values = {};
        let count = 0;
        for (const tag of batch.values) {
            const cached = state.cache.get(tag.id);
            // the same value seen in the loaded last values and again in the stream
            if (cached && cached.timestamp === tag.timestamp && cached.quality !== BAD_BUS && _same(cached.value, tag.value)) {
                continue;
            }
            const entry = { deviceId: batch.deviceId, value: tag.value, timestamp: tag.timestamp };
            if (tag.quality !== undefined) {
                entry.quality = tag.quality;
            }
            state.cache.set(tag.id, entry);
            values[tag.id] = _tag(tag.id, entry);
            count++;
        }
        if (count) {
            _dispatch(projectId, { id: batch.deviceId, values });
        }
    }

    function unfollow(projectId) {
        projectId = Number(projectId);
        const state = followed.get(projectId);
        if (!state) {
            return;
        }
        state.generation++;
        state.reader && state.reader.stop();
        followed.delete(projectId);
    }

    /**
     * Follow exactly these projects
     */
    async function reconcile(projectIds) {
        const wanted = new Set((projectIds || []).map(Number));
        for (const id of Array.from(followed.keys())) {
            if (!wanted.has(id)) {
                unfollow(id);
            }
        }
        await Promise.all(Array.from(wanted).map(id => follow(id)));
    }

    function _onDown() {
        if (down) {
            return;
        }
        down = true;
        logger && logger.warn('scale: the bus is down, the views show the devices disconnected');
        followed.forEach((state, projectId) => {
            const devices = new Set(options.devicesOf ? (options.devicesOf(projectId) || []) : []);
            state.cache.forEach((entry) => {
                devices.add(entry.deviceId);
                entry.quality = BAD_BUS;
            });
            devices.forEach((deviceId) => {
                try {
                    options.emitStatus && options.emitStatus(projectId, deviceId, 'connect-error');
                } catch (err) {
                    logger && logger.error(`scale: status of ${deviceId}: ${err && err.message || err}`);
                }
            });
        });
    }

    function _onUp() {
        if (!down) {
            return;
        }
        down = false;
        logger && logger.info('scale: the bus is back, the values are loaded again');
        followed.forEach((state, projectId) => {
            _load(projectId, state).catch(err => logger && logger.error(`scale: reload of project ${projectId}: ${err && err.message || err}`));
        });
    }

    function _dispatch(projectId, event) {
        try {
            options.dispatch(projectId, event);
        } catch (err) {
            logger && logger.error(`scale: values of project ${projectId}: ${err && err.message || err}`);
        }
    }

    /**
     * The cached values of a project as devices.getDevicesValues() gives them: { deviceId: { tagId: tag } }
     */
    function getDevicesValues(projectId) {
        const state = followed.get(Number(projectId));
        const result = {};
        if (state) {
            state.cache.forEach((entry, tagId) => {
                (result[entry.deviceId] = result[entry.deviceId] || {})[tagId] = _tag(tagId, entry);
            });
        }
        return result;
    }

    /**
     * The cached value of a tag: { id, value, timestamp, quality } or null
     */
    function getTag(projectId, tagId) {
        const state = followed.get(Number(projectId));
        const entry = state && state.cache.get(tagId);
        return entry ? Object.assign(_tag(tagId, entry), { deviceId: entry.deviceId }) : null;
    }

    function close() {
        bus.off('down', _onDown);
        bus.off('up', _onUp);
        for (const id of Array.from(followed.keys())) {
            unfollow(id);
        }
    }

    return {
        follow, unfollow, reconcile, getDevicesValues, getTag, close,
        get down() { return down; },
        projects: () => Array.from(followed.keys())
    };
}

function _tag(tagId, entry) {
    const tag = { id: tagId, value: entry.value, timestamp: entry.timestamp };
    if (entry.quality !== undefined) {
        tag.quality = entry.quality;
    }
    return tag;
}

function _same(a, b) {
    if (a === b) {
        return true;
    }
    if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
        return JSON.stringify(a) === JSON.stringify(b);
    }
    return false;
}

module.exports = { createPublisher, createFront, BAD_BUS };
