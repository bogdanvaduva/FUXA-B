/**
 * Redis connections of the scaled mode (docs/specs/021-horizontal-scaling, design §4.2, ADR-001):
 * a URL or Sentinel, optional password and TLS. Commands fail at once while Redis is down
 * (no offline queue); ioredis reconnects by itself.
 */

'use strict';

const Redis = require('ioredis');

/**
 * @param {*} redis settings.scale.redis { url, sentinels, name, password, tls }
 * @param {*} extra more ioredis options
 */
function createClient(redis, extra) {
    redis = redis || {};
    const options = Object.assign({
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        retryStrategy: (times) => Math.min(times * 200, 2000)
    }, extra || {});
    if (redis.password) {
        options.password = redis.password;
    }
    if (redis.tls) {
        options.tls = typeof redis.tls === 'object' ? redis.tls : {};
    }
    if (Array.isArray(redis.sentinels) && redis.sentinels.length) {
        options.sentinels = redis.sentinels;
        options.name = redis.name || 'mymaster';
        if (redis.sentinelPassword) {
            options.sentinelPassword = redis.sentinelPassword;
        }
        return new Redis(options);
    }
    return new Redis(redis.url || 'redis://127.0.0.1:6379', options);
}

/**
 * One PING on a short-lived connection (start check of the scaled mode)
 */
async function ping(redis) {
    const client = createClient(redis, {
        lazyConnect: true,
        enableOfflineQueue: true,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
        connectTimeout: 5000
    });
    // the connection error (e.g. ECONNREFUSED) says more than the "Connection is closed." of connect()
    let lastError = null;
    client.on('error', err => { lastError = err; });
    try {
        await client.connect();
        const answer = await client.ping();
        if (answer !== 'PONG') {
            throw new Error(`unexpected PING answer ${answer}`);
        }
    } catch (err) {
        throw (lastError && /connection is closed/i.test(String(err && err.message))) ? lastError : err;
    } finally {
        client.disconnect();
    }
}

module.exports = { createClient, ping };
