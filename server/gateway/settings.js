/**
 * Gateway settings: settings.role / settings.gateway, overridden by the environment
 *   FUXA_ROLE              'server' (default) | 'gateway'
 *   FUXA_GATEWAY_ID        gateway id, the value of device.gateway of the devices it reads
 *   FUXA_GATEWAY_SERVER    main server URL, e.g. https://scada.example.com/fuxa (ws/wss/http/https);
 *                          several URLs separated by commas: the gateway fails over between them
 *   FUXA_GATEWAY_APIKEY    API key created in the main server (required when the main server has security)
 *   FUXA_GATEWAY_BACKFILL_MAX  max samples buffered while disconnected (default 10000)
 *   FUXA_GATEWAY_PLUGINS   plugins installed at start, without the main server (spec 020):
 *                          name@version separated by commas; replaces settings.gateway.plugins
 */

'use strict';

const path = require('path');
const protocol = require('../runtime/gateway/protocol');
const { isValidPackageSpec } = require('../runtime/plugins/npm-runtime-service');
const { parseSpec } = require('../runtime/plugins/cli');

const DEFAULTS = {
    id: '',
    server: '',
    apiKey: '',
    batchInterval: 250,             // ms, tag changes are sent together
    reconnectMin: 1000,             // ms, reconnection backoff
    reconnectMax: 30000,
    rejectUnauthorized: true,       // false: accept a self-signed certificate of the main server (wss)
    backfillMax: 10000,             // samples buffered while disconnected (oldest dropped beyond it)
    backfillFile: '',               // default <workDir>/gateway-backfill.jsonl
    cacheFile: '',                  // default <workDir>/gateway-config.json
    plugins: [],                    // ['name@version' | { name, version }] installed at start (spec 020)
};

function isGateway(settings) {
    return (process.env.FUXA_ROLE || (settings && settings.role) || 'server') === 'gateway';
}

/**
 * Resolved gateway settings, throws when they are not valid
 */
function resolve(settings) {
    const gw = Object.assign({}, DEFAULTS, (settings && settings.gateway) || {});
    if (process.env.FUXA_GATEWAY_ID) {
        gw.id = process.env.FUXA_GATEWAY_ID;
    }
    if (process.env.FUXA_GATEWAY_SERVER) {
        gw.server = process.env.FUXA_GATEWAY_SERVER;
    }
    if (process.env.FUXA_GATEWAY_APIKEY) {
        gw.apiKey = process.env.FUXA_GATEWAY_APIKEY;
    }
    if (process.env.FUXA_GATEWAY_BACKFILL_MAX) {
        gw.backfillMax = Number(process.env.FUXA_GATEWAY_BACKFILL_MAX);
    }
    gw.backfillMax = Number.isFinite(Number(gw.backfillMax)) && Number(gw.backfillMax) > 0
        ? Math.floor(Number(gw.backfillMax)) : DEFAULTS.backfillMax;
    if (process.env.FUXA_GATEWAY_BACKFILL_FILE) {
        gw.backfillFile = process.env.FUXA_GATEWAY_BACKFILL_FILE;
    }
    gw.backfillFile = gw.backfillFile || path.join(settings.workDir || process.cwd(), 'gateway-backfill.jsonl');
    if (!protocol.isValidGatewayId(gw.id)) {
        throw new Error('gateway: settings.gateway.id (or FUXA_GATEWAY_ID) is missing or invalid (letters, digits, . _ -, max 64)');
    }
    // one URL, or several (array, or separated by commas) of the servers of a high availability group
    const servers = (Array.isArray(gw.server) ? gw.server : String(gw.server || '').split(','))
        .map(server => String(server).trim()).filter(server => server);
    gw.urls = (servers.length ? servers : ['']).map(serverUrl);
    gw.url = gw.urls[0];
    gw.cacheFile = gw.cacheFile || path.join(settings.workDir || process.cwd(), 'gateway-config.json');
    // the local plugin list (spec 020): invalid entries are dropped and returned in invalidPlugins
    const pluginSource = process.env.FUXA_GATEWAY_PLUGINS !== undefined
        ? String(process.env.FUXA_GATEWAY_PLUGINS).split(',')
        : (Array.isArray(gw.plugins) ? gw.plugins : []);
    gw.plugins = [];
    gw.invalidPlugins = [];
    pluginSource.forEach((item) => {
        if (typeof item === 'string' && !item.trim()) {
            return;
        }
        const entry = parsePluginSpec(item);
        if (entry) {
            if (!gw.plugins.some(other => other.name === entry.name)) {
                gw.plugins.push(entry);
            }
        } else {
            gw.invalidPlugins.push(typeof item === 'string' ? item.trim() : JSON.stringify(item));
        }
    });
    return gw;
}

/**
 * A plugin of the local list: 'name@version' (the last @ after the first character) or { name, version };
 * null when the name or the exact version is not valid (spec 020)
 */
function parsePluginSpec(item) {
    if (typeof item === 'string') {
        return parseSpec(item);
    }
    return item && typeof item === 'object' && isValidPackageSpec(item.name, item.version)
        ? { name: item.name, version: item.version } : null;
}

/**
 * WebSocket URL of the hub from the main server URL: http://host:1881/fuxa -> ws://host:1881/fuxa/gateway
 */
function serverUrl(server) {
    let url;
    try {
        url = new URL(server);
    } catch (err) {
        throw new Error('gateway: settings.gateway.server (or FUXA_GATEWAY_SERVER) is missing or not a URL');
    }
    if (url.protocol === 'http:') {
        url.protocol = 'ws:';
    } else if (url.protocol === 'https:') {
        url.protocol = 'wss:';
    } else if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        throw new Error(`gateway: unsupported server protocol '${url.protocol}'`);
    }
    let pathname = url.pathname.replace(/\/+$/, '');
    if (!pathname.endsWith(protocol.PATH)) {
        pathname += protocol.PATH;
    }
    url.pathname = pathname;
    return url.toString();
}

module.exports = {
    isGateway,
    resolve,
    serverUrl,
    parsePluginSpec,
};
