/**
 * Bus of the scaled mode over Redis Streams (docs/specs/021-horizontal-scaling, design §4.2, ADR-001,
 * keys in data-model §3): live values and their last value per tag, project events, commands with a
 * deadline and their replies.
 *
 * The same interface is implemented in memory by test/helpers/memory-bus.js (contract tests in
 * test/scale/bus.test.js run on both).
 */

'use strict';

const EventEmitter = require('events');
const crypto = require('crypto');

const BLOCK_MS = 1000;          // a blocking read returns at least this often (stop is noticed)
const RETRY_MS = 500;           // a failed read is retried after

/**
 * A bus error with a code: timeout, bus-unavailable, no-owner, refused, or the device's own
 */
function busError(code, message) {
    const err = new Error(message || code);
    err.code = code;
    return err;
}

/**
 * Values of a device change ({ tagId: { id, value, timestamp, quality } } or an array of them) as
 * [[tagId, value, timestampMs, quality], ...]. Most drivers keep them in an array indexed by tag id
 * (varsValue = []; varsValue[tagId] = ...): its length is 0, only Object.values sees them.
 */
function encodeValues(values) {
    const list = Object.values(values || {});
    const result = [];
    for (const tag of list) {
        if (!tag || tag.id === undefined || tag.id === null) {
            continue;
        }
        let value = tag.value;
        if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) {
            value = Array.from(value);
        }
        result.push([tag.id, value === undefined ? null : value, Number(tag.timestamp) || Date.now(), tag.quality === undefined ? null : tag.quality]);
    }
    return result;
}

function decodeValues(list) {
    return (list || []).map(([id, value, timestamp, quality]) => {
        const tag = { id, value, timestamp };
        if (quality !== null && quality !== undefined) {
            tag.quality = quality;
        }
        return tag;
    });
}

function _fields(array) {
    const result = {};
    for (let i = 0; i + 1 < array.length; i += 2) {
        result[array[i]] = array[i + 1];
    }
    return result;
}

/**
 * @param {*} options { config (runtime/scale config: node, redis, commandTimeoutMs, streamMaxLen), logger,
 *                      metrics, client (an ioredis client; default: created from config.redis) }
 */
function create(options) {
    const cfg = options.config;
    const logger = options.logger || console;
    const metrics = options.metrics || null;
    const prefix = (cfg.redis && cfg.redis.prefix) || 'fuxa';
    const node = cfg.node;
    const maxLen = Object.assign({ values: 100000, events: 10000, commands: 10000 }, cfg.streamMaxLen || {});
    const emitter = new EventEmitter();
    const client = options.client || require('./redis').createClient(cfg.redis);
    const readers = new Set();
    const pending = new Map();          // command id -> { resolve, reject, timer }
    var connected = client.status === 'ready';
    var closed = false;
    var replyReader = null;
    var replyStarting = null;

    const key = {
        values: (pid) => `${prefix}:p:${pid}:values`,
        last: (pid) => `${prefix}:p:${pid}:last`,
        events: (pid) => `${prefix}:p:${pid}:events`,
        alarms: (pid) => `${prefix}:p:${pid}:alarms`,
        cmd: (to) => `${prefix}:cmd:${to}`,
        reply: (to) => `${prefix}:reply:${to}`,
        gw: () => `${prefix}:gw`
    };

    client.on('ready', () => _setConnected(true));
    client.on('close', () => _setConnected(false));
    client.on('end', () => _setConnected(false));
    client.on('error', (err) => {
        _log('debug', `scale bus: ${err && err.message || err}`);
    });

    function _setConnected(value) {
        if (connected === value || closed) {
            return;
        }
        connected = value;
        if (value) {
            _log('info', 'scale bus: Redis connected');
        } else {
            _log('warn', 'scale bus: Redis connection lost');
            // the replies can't come back: the commands in flight fail now
            for (const [id, entry] of pending) {
                pending.delete(id);
                clearTimeout(entry.timer);
                entry.reject(busError('bus-unavailable', 'the bus is not available'));
            }
        }
        emitter.emit(value ? 'up' : 'down');
    }

    function _unavailable() {
        return busError('bus-unavailable', 'the bus is not available');
    }

    function _count(name, n) {
        if (metrics && typeof metrics.counter === 'function') {
            metrics.counter(name).inc(n === undefined ? 1 : n);
        }
    }

    // ---- values ----

    /**
     * XADD the values of a device change and HSET the last value of each tag, in one pipeline
     * @returns the stream id
     */
    async function publishValues(projectId, deviceId, values, epoch) {
        if (!connected) {
            throw _unavailable();
        }
        const encoded = encodeValues(values);
        if (!encoded.length) {
            return null;
        }
        const last = [];
        for (const tag of encoded) {
            last.push(String(tag[0]), JSON.stringify([deviceId, tag[1], tag[2], tag[3]]));
        }
        const result = await client.pipeline()
            .xadd(key.values(projectId), 'MAXLEN', '~', maxLen.values, '*',
                'd', String(deviceId), 'n', node, 'e', String(epoch || 0), 'v', JSON.stringify(encoded))
            .hset(key.last(projectId), ...last)
            .exec();
        for (const [err] of result) {
            if (err) {
                throw err;
            }
        }
        _count('bus.values.out', encoded.length);
        return result[0][1];
    }

    /**
     * The last value of every tag of the project, and the id of the stream before it was read: reading the
     * stream from lastId afterwards misses nothing (a value seen twice has the same timestamp)
     * @returns { lastId, values: Map<tagId, { deviceId, value, timestamp, quality }> }
     */
    async function loadLast(projectId) {
        if (!connected) {
            throw _unavailable();
        }
        const top = await client.xrevrange(key.values(projectId), '+', '-', 'COUNT', 1);
        const lastId = top && top.length ? top[0][0] : '0-0';
        const hash = await client.hgetall(key.last(projectId));
        const values = new Map();
        for (const [tagId, text] of Object.entries(hash || {})) {
            try {
                const [deviceId, value, timestamp, quality] = JSON.parse(text);
                const entry = { deviceId, value, timestamp };
                if (quality !== null && quality !== undefined) {
                    entry.quality = quality;
                }
                values.set(tagId, entry);
            } catch (err) {
                _log('warn', `scale bus: bad last value of ${tagId}`);
            }
        }
        return { lastId, values };
    }

    /**
     * Read the values stream from fromId ('$' = only new entries)
     * @param onBatch ({ id, deviceId, node, epoch, values: [{ id, value, timestamp, quality }] })
     * @returns { stop() }
     */
    function readValues(projectId, fromId, onBatch) {
        return _reader(key.values(projectId), fromId, (id, f) => {
            let values = [];
            try {
                values = decodeValues(JSON.parse(f.v));
            } catch (err) {
                _log('warn', `scale bus: bad values entry ${id}`);
            }
            _count('bus.values.in', values.length);
            return onBatch({ id, deviceId: f.d, node: f.n, epoch: Number(f.e) || 0, values });
        });
    }

    // ---- events ----

    /**
     * XADD a project event; an alarms-snapshot is also kept as the project's last alarms
     */
    async function publishEvent(projectId, type, data) {
        if (!connected) {
            throw _unavailable();
        }
        const json = JSON.stringify(data === undefined ? null : data);
        const pipeline = client.pipeline()
            .xadd(key.events(projectId), 'MAXLEN', '~', maxLen.events, '*', 't', type, 'j', json);
        if (type === 'alarms-snapshot') {
            pipeline.set(key.alarms(projectId), json);
        }
        const result = await pipeline.exec();
        for (const [err] of result) {
            if (err) {
                throw err;
            }
        }
        return result[0][1];
    }

    /**
     * @param onEvent ({ id, type, data })
     * @returns { stop() }
     */
    function readEvents(projectId, fromId, onEvent) {
        return _reader(key.events(projectId), fromId, (id, f) => {
            let data = null;
            try {
                data = JSON.parse(f.j);
            } catch (err) {
                _log('warn', `scale bus: bad event entry ${id}`);
            }
            return onEvent({ id, type: f.t, data });
        });
    }

    /**
     * The last alarms-snapshot of the project, null if none
     */
    async function getAlarms(projectId) {
        if (!connected) {
            throw _unavailable();
        }
        const text = await client.get(key.alarms(projectId));
        return text ? JSON.parse(text) : null;
    }

    // ---- commands ----

    /**
     * Send a command to a node and wait for its reply until the deadline
     * @param cmd { type, ...payload }
     * @param opts { timeoutMs }
     * @returns the result of the command; rejects with code timeout, bus-unavailable or the remote error
     */
    async function sendCommand(toNode, cmd, opts) {
        if (!connected || closed) {
            throw _unavailable();
        }
        await _startReplies();
        const timeoutMs = (opts && opts.timeoutMs) || cfg.commandTimeoutMs || 5000;
        const id = crypto.randomUUID();
        const deadline = Date.now() + timeoutMs;
        const payload = Object.assign({}, cmd);
        delete payload.type;
        const result = new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                pending.delete(id);
                _count('bus.commands.timeout');
                reject(busError('timeout', `no reply of ${toNode} within ${timeoutMs} ms`));
            }, timeoutMs);
            pending.set(id, { resolve, reject, timer });
        });
        try {
            await client.xadd(key.cmd(toNode), 'MAXLEN', '~', maxLen.commands, '*',
                'id', id, 'f', node, 'dl', String(deadline), 't', String(cmd.type), 'j', JSON.stringify(payload));
        } catch (err) {
            const entry = pending.get(id);
            if (entry) {
                pending.delete(id);
                clearTimeout(entry.timer);
            }
            throw connected ? err : _unavailable();
        }
        _count('bus.commands.out');
        return result;
    }

    async function _startReplies() {
        if (replyReader) {
            return;
        }
        if (!replyStarting) {
            replyStarting = (async () => {
                // from the current end: the reader must be in place before the first command goes out
                const fromId = await _lastId(key.reply(node));
                replyReader = _reader(key.reply(node), fromId, (id, f) => {
                    const entry = pending.get(f.id);
                    if (!entry) {
                        return;
                    }
                    pending.delete(f.id);
                    clearTimeout(entry.timer);
                    let data = null;
                    try {
                        data = JSON.parse(f.j);
                    } catch (err) {
                        data = null;
                    }
                    if (f.ok === '1') {
                        entry.resolve(data);
                    } else {
                        entry.reject(busError((data && data.code) || 'error', (data && data.message) || 'command failed'));
                    }
                });
            })().finally(() => {
                replyStarting = null;
            });
        }
        await replyStarting;
    }

    /**
     * Serve the commands sent to this node, from now on. A command past its deadline is dropped (never
     * run late); the handler's result or error is the reply.
     * @param handler async ({ id, from, type, deadline, ...payload }) => result
     * @returns { stop() }
     */
    function serveCommands(handler) {
        let reader = null;
        let stopped = false;
        const start = async () => {
            while (!stopped && !closed) {
                try {
                    const fromId = await _lastId(key.cmd(node));
                    if (stopped) {
                        return;
                    }
                    reader = _reader(key.cmd(node), fromId, (id, f) => _serve(handler, f));
                    return reader.ready;
                } catch (err) {
                    await _sleep(RETRY_MS);
                }
            }
        };
        const started = start();
        return {
            ready: started,
            stop() {
                stopped = true;
                reader && reader.stop();
            }
        };
    }

    async function _serve(handler, f) {
        const deadline = Number(f.dl) || 0;
        if (deadline && Date.now() > deadline) {
            _count('bus.commands.late');
            _log('warn', `scale bus: command ${f.t} from ${f.f} dropped, past its deadline`);
            return;
        }
        let payload = {};
        try {
            payload = JSON.parse(f.j) || {};
        } catch (err) {
            payload = {};
        }
        let ok = true;
        let data;
        try {
            data = await handler(Object.assign({}, payload, { id: f.id, from: f.f, type: f.t, deadline }));
        } catch (err) {
            ok = false;
            data = { code: (err && err.code) || 'error', message: (err && err.message) || String(err) };
        }
        _count('bus.commands.in');
        try {
            await client.xadd(key.reply(f.f), 'MAXLEN', '~', maxLen.commands, '*',
                'id', f.id, 'ok', ok ? '1' : '0', 'j', JSON.stringify(data === undefined ? null : data));
        } catch (err) {
            _log('warn', `scale bus: reply to ${f.f} not sent: ${err && err.message || err}`);
        }
    }

    // ---- gateways (data-model §3: gateway id -> front node) ----

    async function setGateway(gatewayId, frontNode) {
        if (!connected) {
            throw _unavailable();
        }
        if (frontNode) {
            await client.hset(key.gw(), gatewayId, frontNode);
        } else {
            await client.hdel(key.gw(), gatewayId);
        }
    }

    async function getGateways() {
        if (!connected) {
            throw _unavailable();
        }
        return (await client.hgetall(key.gw())) || {};
    }

    // ---- reading streams ----

    async function _lastId(streamKey) {
        const top = await client.xrevrange(streamKey, '+', '-', 'COUNT', 1);
        return top && top.length ? top[0][0] : '0-0';
    }

    /**
     * A loop of blocking XREAD on its own connection; the handler is awaited entry by entry (order kept).
     * Errors (Redis down) are retried; the position is kept, so nothing is lost while the stream holds it.
     */
    function _reader(streamKey, fromId, onEntry) {
        const conn = client.duplicate();
        conn.on('error', () => {});
        let position = fromId || '$';
        let stopped = false;
        let markReady;
        const handle = {
            // resolves when the read position is fixed: entries added afterwards are read
            ready: new Promise(resolve => { markReady = resolve; }),
            stop() {
                if (stopped) {
                    return;
                }
                stopped = true;
                readers.delete(handle);
                markReady();
                conn.disconnect();
            }
        };
        readers.add(handle);
        (async () => {
            while (position === '$' && !stopped) {
                try {
                    position = await _lastIdOn(conn, streamKey);
                } catch (err) {
                    await _sleep(RETRY_MS);
                }
            }
            markReady();
            while (!stopped) {
                if (conn.status !== 'ready') {
                    await _readyOrTimeout(conn, RETRY_MS);
                    continue;
                }
                let result;
                try {
                    result = await conn.xread('COUNT', 1000, 'BLOCK', BLOCK_MS, 'STREAMS', streamKey, position);
                } catch (err) {
                    if (stopped) {
                        return;
                    }
                    await _sleep(RETRY_MS);
                    continue;
                }
                if (!result) {
                    continue;
                }
                for (const [, entries] of result) {
                    for (const [id, array] of entries) {
                        position = id;
                        if (stopped) {
                            return;
                        }
                        try {
                            await onEntry(id, _fields(array));
                        } catch (err) {
                            _log('error', `scale bus: ${streamKey} entry ${id}: ${err && err.message || err}`);
                        }
                    }
                }
            }
        })();
        return handle;
    }

    async function _lastIdOn(conn, streamKey) {
        if (conn.status !== 'ready') {
            await new Promise((resolve, reject) => {
                conn.once('ready', resolve);
                conn.once('end', () => reject(new Error('closed')));
            });
        }
        const top = await conn.xrevrange(streamKey, '+', '-', 'COUNT', 1);
        return top && top.length ? top[0][0] : '0-0';
    }

    async function close() {
        closed = true;
        for (const reader of Array.from(readers)) {
            reader.stop();
        }
        replyReader = null;
        for (const [id, entry] of pending) {
            pending.delete(id);
            clearTimeout(entry.timer);
            entry.reject(_unavailable());
        }
        if (!options.client) {
            client.disconnect();
        }
        emitter.removeAllListeners();
    }

    function _log(level, message) {
        if (logger && typeof logger[level] === 'function') {
            logger[level](message);
        }
    }

    return {
        get connected() { return connected && !closed; },
        get node() { return node; },
        on: (event, fn) => emitter.on(event, fn),
        off: (event, fn) => emitter.off(event, fn),
        publishValues, loadLast, readValues,
        publishEvent, readEvents, getAlarms,
        sendCommand, serveCommands,
        setGateway, getGateways,
        close,
        // for tests and the status page
        keys: key
    };
}

function _readyOrTimeout(conn, ms) {
    return new Promise(resolve => {
        const done = () => {
            clearTimeout(timer);
            conn.off('ready', done);
            conn.off('end', done);
            resolve();
        };
        const timer = setTimeout(done, ms);
        conn.once('ready', done);
        conn.once('end', done);
    });
}

function _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { create, busError, encodeValues, decodeValues };
