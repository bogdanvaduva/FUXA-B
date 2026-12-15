'use strict';

/**
 * In-memory bus for the scaled-mode tests (spec 021 design §4.2): the real runtime/scale/bus.js over a
 * fake of the few ioredis calls it uses, all clients of one hub sharing the same streams and hashes
 * (one hub = one Redis). hub.down() / hub.up() simulate a Redis outage.
 *
 *   const hub = createHub();
 *   const busA = createMemoryBus(hub, { node: 'a' });
 */

const EventEmitter = require('events');
const busModule = require('../../runtime/scale/bus');

function createHub() {
    const streams = new Map();      // key -> [{ id, fields: [] }]
    const hashes = new Map();       // key -> Map
    const strings = new Map();
    const clients = new Set();
    const wakeup = new EventEmitter();
    wakeup.setMaxListeners(0);
    let seq = 0;
    let lastMs = 0;
    let isUp = true;

    function nextId() {
        const now = Date.now();
        if (now > lastMs) {
            lastMs = now;
            seq = 0;
        } else {
            seq++;
        }
        return `${lastMs}-${seq}`;
    }

    function compare(a, b) {
        const [am, as] = a.split('-').map(Number);
        const [bm, bs] = b.split('-').map(Number);
        return am !== bm ? am - bm : as - bs;
    }

    function xadd(key, args) {
        // [MAXLEN, ~, n,] *, field, value, ...
        let i = 0;
        let maxLen = null;
        if (String(args[0]).toUpperCase() === 'MAXLEN') {
            i = args[1] === '~' ? 3 : 2;
            maxLen = Number(args[i - 1]);
        }
        i++;    // '*'
        const fields = args.slice(i).map(String);
        const id = nextId();
        const list = streams.get(key) || [];
        list.push({ id, fields });
        if (maxLen && list.length > maxLen) {
            list.splice(0, list.length - maxLen);
        }
        streams.set(key, list);
        wakeup.emit(key);
        return id;
    }

    function after(key, id, count) {
        const list = streams.get(key) || [];
        return list.filter(e => compare(e.id, id) > 0).slice(0, count).map(e => [e.id, e.fields.slice()]);
    }

    function hset(key, args) {
        const map = hashes.get(key) || new Map();
        for (let i = 0; i + 1 < args.length; i += 2) {
            map.set(String(args[i]), String(args[i + 1]));
        }
        hashes.set(key, map);
        return args.length / 2;
    }

    function createClient() {
        const client = new EventEmitter();
        client.status = isUp ? 'ready' : 'connecting';
        const check = () => {
            if (!isUp || client.status !== 'ready') {
                throw new Error("Stream isn't writeable and enableOfflineQueue options is false");
            }
        };
        const run = (fn) => new Promise((resolve, reject) => {
            setImmediate(() => {
                try {
                    check();
                    resolve(fn());
                } catch (err) {
                    reject(err);
                }
            });
        });
        client.xadd = (key, ...args) => run(() => xadd(key, args));
        client.hset = (key, ...args) => run(() => hset(key, args));
        client.hdel = (key, field) => run(() => (hashes.get(key) || new Map()).delete(field) ? 1 : 0);
        client.hgetall = (key) => run(() => Object.fromEntries(hashes.get(key) || []));
        client.get = (key) => run(() => (strings.has(key) ? strings.get(key) : null));
        client.set = (key, value) => run(() => { strings.set(key, String(value)); return 'OK'; });
        client.xrevrange = (key) => run(() => {
            const list = streams.get(key) || [];
            return list.length ? [[list[list.length - 1].id, list[list.length - 1].fields.slice()]] : [];
        });
        client.xread = (...args) => {
            // COUNT n BLOCK ms STREAMS key id
            const count = Number(args[args.indexOf('COUNT') + 1]) || 1000;
            const block = Number(args[args.indexOf('BLOCK') + 1]) || 0;
            const key = args[args.indexOf('STREAMS') + 1];
            const id = args[args.indexOf('STREAMS') + 2];
            return new Promise((resolve, reject) => {
                try {
                    check();
                } catch (err) {
                    return setImmediate(() => reject(err));
                }
                const ready = after(key, id, count);
                if (ready.length) {
                    return setImmediate(() => resolve([[key, ready]]));
                }
                let timer = null;
                const done = (value, err) => {
                    clearTimeout(timer);
                    wakeup.off(key, onAdd);
                    client.off('close', onClose);
                    err ? reject(err) : resolve(value);
                };
                const onAdd = () => {
                    const entries = after(key, id, count);
                    if (entries.length) {
                        done([[key, entries]]);
                    }
                };
                const onClose = () => done(null, new Error('Connection is closed.'));
                wakeup.on(key, onAdd);
                client.on('close', onClose);
                timer = setTimeout(() => done(null), block);
            });
        };
        client.pipeline = () => {
            const ops = [];
            const p = {
                xadd: (key, ...args) => { ops.push(() => xadd(key, args)); return p; },
                hset: (key, ...args) => { ops.push(() => hset(key, args)); return p; },
                set: (key, value) => { ops.push(() => { strings.set(key, String(value)); return 'OK'; }); return p; },
                exec: () => run(() => ops.map(op => [null, op()]))
            };
            return p;
        };
        client.duplicate = () => createClient();
        client.disconnect = () => {
            if (client.status === 'end') {
                return;
            }
            client.status = 'end';
            clients.delete(client);
            client.emit('close');
            client.emit('end');
        };
        clients.add(client);
        return client;
    }

    return {
        client: createClient,
        streams, hashes, strings,
        get isUp() { return isUp; },
        /** Redis goes away: every client is closed until up() */
        down() {
            isUp = false;
            for (const client of clients) {
                if (client.status === 'ready') {
                    client.status = 'reconnecting';
                    client.emit('close');
                }
            }
        },
        up() {
            isUp = true;
            for (const client of clients) {
                if (client.status === 'reconnecting' || client.status === 'connecting') {
                    client.status = 'ready';
                    client.emit('ready');
                }
            }
        }
    };
}

/**
 * @param {*} hub createHub()
 * @param {*} config { node, redis: { prefix }, commandTimeoutMs, streamMaxLen }
 */
function createMemoryBus(hub, config, options) {
    const cfg = Object.assign({ redis: { prefix: 'fuxa' }, commandTimeoutMs: 1000 }, config);
    return busModule.create(Object.assign({ config: cfg, logger: quietLogger(), client: hub.client() }, options || {}));
}

function quietLogger() {
    return { debug() {}, info() {}, warn() {}, error() {} };
}

module.exports = { createHub, createMemoryBus };
