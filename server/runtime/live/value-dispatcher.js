/**
 * Value dispatcher (docs/specs/021-horizontal-scaling, design §2.3, ADR-006): sends the changed tag
 * values only to the sockets that subscribed to them, grouped in a window.
 *
 *  - index tag id -> sockets subscribed to it (a socket in the room of the project is a receiver);
 *  - the tag read permission (spec 012) is the socket's denied set, computed once per version;
 *  - windowMs > 0: per socket the latest value of each tag is kept and sent at the end of the window,
 *    one message for all devices ({ batch: [{ id, values }] }) to clients that connected with vb=1,
 *    one { id, values } per device to the others;
 *  - windowMs = 0: every change is sent at once, as before;
 *  - the drivers emit all the values of a device at each change: a tag whose timestamp and value did not
 *    change since it was last sent to the socket is skipped, except for a snapshot (event.force: 'get', sendLastValue);
 *    a new subscription starts empty, so a (re)connected view gets every value at the next emit.
 * Sockets are reached only through the live channel's rooms (socket.projectRoom).
 */

'use strict';

const DEVICE_VALUES = 'device-values';

/**
 * @param {*} options {
 *   windowMs: number | () => number,
 *   deniedOf: (socket, projectId) => Set | null    // tags the socket may not read, null = no permission active
 *   logger, metrics (optional), now: () => ms (tests)
 * }
 */
function ValueDispatcher(options) {
    const logger = options.logger;
    const metrics = options.metrics || null;
    const now = options.now || Date.now;
    const windowOf = typeof options.windowMs === 'function' ? options.windowMs : () => options.windowMs;
    const deniedOf = options.deniedOf || (() => null);
    const index = new Map();                // tagId -> Set<socket>
    const pending = new Map();              // socket -> Map<deviceId, Map<tagId, value>>
    var timer = null;

    /**
     * Set the subscription of the socket (replaces the previous one)
     */
    this.subscribe = function (socket, tagIds) {
        _removeFromIndex(socket);
        const subs = new Set(Array.isArray(tagIds) ? tagIds.filter(id => typeof id === 'string') : []);
        socket.valueSubscriptions = subs;
        socket.valueSent = new Map();           // tagId -> { ts, value } last sent
        subs.forEach(id => {
            let set = index.get(id);
            if (!set) {
                set = new Set();
                index.set(id, set);
            }
            set.add(socket);
        });
    };

    this.unsubscribe = function (socket) {
        _removeFromIndex(socket);
        socket.valueSubscriptions = new Set();
        socket.valueSent = new Map();
        pending.delete(socket);
    };

    this.subscribedCount = () => index.size;

    /**
     * Values of one device changed in the project of room
     * @param {*} room room of the project (live channel)
     * @param {*} projectId undefined = open project (for the read permission)
     * @param {*} event { id: deviceId, values: { tagId: { id, value, timestamp, quality } } }
     */
    this.push = function (room, projectId, event) {
        if (!room || !event || !event.values) {
            return;
        }
        const deviceId = event.id;
        const windowMs = windowOf() || 0;
        // receivers: socket -> [tags], only subscribed sockets of the room, readable tags
        const receivers = new Map();
        const deniedCache = new Map();
        // Object.values also for an array: most drivers emit an array indexed by tag id (length 0)
        const tags = Object.values(event.values);
        for (const tag of tags) {
            if (!tag || tag.id === undefined) {
                continue;
            }
            const sockets = index.get(tag.id);
            if (!sockets) {
                continue;
            }
            for (const socket of sockets) {
                if (socket.projectRoom !== room) {
                    continue;
                }
                let denied = deniedCache.get(socket);
                if (denied === undefined) {
                    try {
                        denied = deniedOf(socket, projectId) || null;
                    } catch (err) {
                        logger && logger.error(`${DEVICE_VALUES}: ${err && err.message || err}`);
                        denied = ALL;
                    }
                    deniedCache.set(socket, denied);
                }
                if (denied && (denied === ALL || denied.has(tag.id))) {
                    continue;
                }
                const hasTs = tag.timestamp !== undefined && tag.timestamp !== null;
                if (hasTs && socket.valueSent) {
                    const sent = socket.valueSent.get(tag.id);
                    if (!event.force && sent && sent.ts === tag.timestamp && sent.value === tag.value) {
                        continue;                   // not updated since it was sent to this socket
                    }
                    socket.valueSent.set(tag.id, { ts: tag.timestamp, value: tag.value });
                }
                let list = receivers.get(socket);
                if (!list) {
                    list = [];
                    receivers.set(socket, list);
                }
                list.push(tag);
            }
        }
        if (!receivers.size) {
            return;
        }
        if (windowMs <= 0) {
            receivers.forEach((list, socket) => _emit(socket, [{ id: deviceId, values: list.map(_toSend) }], false));
            return;
        }
        receivers.forEach((list, socket) => {
            let devices = pending.get(socket);
            if (!devices) {
                devices = new Map();
                pending.set(socket, devices);
            }
            let values = devices.get(deviceId);
            if (!values) {
                values = new Map();
                devices.set(deviceId, values);
            }
            list.forEach(tag => values.set(tag.id, _toSend(tag)));       // latest value wins
        });
        if (!timer) {
            timer = setTimeout(() => {
                timer = null;
                this.flush();
            }, windowMs);
            if (timer.unref) {
                timer.unref();
            }
        }
    };

    /**
     * Send what is pending, one message per socket (vb) or per device
     */
    this.flush = function () {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        const batch = Array.from(pending.entries());
        pending.clear();
        for (const [socket, devices] of batch) {
            if (!socket.connected && socket.connected !== undefined) {
                continue;
            }
            const list = [];
            devices.forEach((values, deviceId) => list.push({ id: deviceId, values: Array.from(values.values()) }));
            _emit(socket, list, true);
        }
    };

    this.close = function () {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        pending.clear();
    };

    function _emit(socket, list, grouped) {
        try {
            let count = 0;
            const t = now();
            list.forEach(device => {
                count += device.values.length;
                if (metrics) {
                    device.values.forEach(v => {
                        if (typeof v.timestamp === 'number') {
                            metrics.histogram('values.delayMs').record(t - v.timestamp);
                        }
                    });
                }
            });
            if (grouped && _wantsBatch(socket)) {
                socket.emit(DEVICE_VALUES, { batch: list });
            } else {
                list.forEach(device => socket.emit(DEVICE_VALUES, device));
            }
            if (metrics) {
                metrics.counter('values.out').inc(count);
            }
        } catch (err) {
            logger && logger.error(`${DEVICE_VALUES}: ${err && err.message || err}`);
        }
    }

    function _removeFromIndex(socket) {
        const subs = socket.valueSubscriptions;
        if (!subs) {
            return;
        }
        subs.forEach(id => {
            const set = index.get(id);
            if (set) {
                set.delete(socket);
                if (!set.size) {
                    index.delete(id);
                }
            }
        });
    }
}

const ALL = { has: () => true };     // a socket whose read filter failed: nothing is sent

function _toSend(tag) {
    return { id: tag.id, value: tag.value, timestamp: tag.timestamp, quality: tag.quality };
}

function _wantsBatch(socket) {
    const query = socket && socket.handshake && socket.handshake.query;
    return !!(query && (query.vb === '1' || query.vb === 1 || query.vb === true));
}

module.exports = {
    create: (options) => new ValueDispatcher(options),
    DEVICE_VALUES: DEVICE_VALUES
};
