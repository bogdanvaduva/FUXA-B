/**
 * Gateway agent (settings.role 'gateway'): headless FUXA that reads only the devices the main server
 * assigns to it (device.gateway === gateway id, in any project of the main server) and pushes their
 * values to the main server's gateway hub. The main server writes and browses through it.
 *
 * - Connects out to the main server (works behind NAT / firewall), reconnects with backoff.
 * - Keeps the last config in a local file: after a restart without the main server it reads the devices
 *   again, and after the reconnection it sends all the current values (snapshot).
 * - Every device has its own event bus and its own credentials (device ids repeat across projects).
 */

'use strict';

const fs = require('fs');
const EventEmitter = require('events');
const WebSocket = require('ws');
const protocol = require('../runtime/gateway/protocol');

const { MessageType } = protocol;

const LONG_RETRY = 60000;               // ms, after a refused authentication / id

/**
 * @param {*} options { settings, gateway: resolved gateway settings, logger, plugins, Device, version }
 */
function GatewayAgent(options) {
    const settings = options.settings;
    const gw = options.gateway;
    const logger = options.logger;
    const Device = options.Device;
    const plugins = options.plugins;
    const version = options.version || '';

    const devices = new Map();          // deviceKey -> entry
    var ws = null;
    var online = false;                 // socket open and config received
    var stopped = true;
    var reconnectTimer = null;
    var reconnectDelay = gw.reconnectMin;
    var batchTimer = null;
    var healthTimer = null;
    var configRev = null;
    const urls = (Array.isArray(gw.urls) && gw.urls.length) ? gw.urls : [gw.url];
    var urlIndex = 0;                   // the server URL in use (failover between the URLs of a group)
    var roundOpened = false;            // a connection opened since the round over the URLs started
    var applying = Promise.resolve();   // configs are applied one after the other

    // the device drivers see a runtime with only what they need: role 'gateway' disables the proxy
    const deviceSettings = Object.assign(Object.create(settings), { role: 'gateway', daqEnabled: false });

    this.start = function () {
        stopped = false;
        const cached = _readCache();
        if (cached) {
            logger.info(`gateway '${gw.id}': start the ${_countDevices(cached.projects)} devices of the cached config`);
            _applyConfig(cached.projects);
            configRev = cached.rev;
        }
        batchTimer = setInterval(_flush, gw.batchInterval);
        healthTimer = setInterval(_sendHealth, protocol.HEALTH_INTERVAL);
        _connect();
    };

    this.stop = async function () {
        stopped = true;
        await applying;
        clearTimeout(reconnectTimer);
        clearInterval(batchTimer);
        clearInterval(healthTimer);
        if (ws) {
            ws.removeAllListeners('close');
            ws.close(1001, 'gateway stop');
            ws = null;
        }
        online = false;
        await Promise.all(Array.from(devices.values()).map(_stopEntry));
        devices.clear();
    };

    this.isOnline = function () {
        return online;
    };

    this.getDevices = function () {
        return devices;
    };

    // --- connection -----------------------------------------------------------------------------

    var _connect = function () {
        if (stopped) {
            return;
        }
        const headers = {};
        headers[protocol.HEADER_GATEWAY_ID] = gw.id;
        headers[protocol.HEADER_VERSION] = version;
        if (gw.apiKey) {
            headers[protocol.HEADER_API_KEY] = gw.apiKey;
        }
        const url = urls[urlIndex];
        logger.info(`gateway '${gw.id}': connect to ${url}`, true);
        const socket = new WebSocket(url, { headers: headers, rejectUnauthorized: gw.rejectUnauthorized !== false });
        ws = socket;
        socket.on('open', () => {
            reconnectDelay = gw.reconnectMin;
            roundOpened = true;
            logger.info(`gateway '${gw.id}': connected to the main server`);
        });
        socket.on('message', data => _onMessage(data));
        socket.on('error', err => logger.warn(`gateway '${gw.id}': ${err.message || err}`));
        socket.on('close', (code, reason) => {
            if (ws !== socket) {
                return;
            }
            ws = null;
            const wasOnline = online;
            online = false;
            const text = reason ? reason.toString() : '';
            let delay = reconnectDelay;
            // next server of the group; the backoff applies once a whole round failed
            urlIndex = (urlIndex + 1) % urls.length;
            const roundDone = urlIndex === 0;
            if (code === 4401 || code === 4400 || code === 4409) {
                logger.error(`gateway '${gw.id}': refused by the main server (${code} ${text}), retry in ${LONG_RETRY / 1000}s`);
                delay = LONG_RETRY;
            } else if (code === 4503) {
                logger.info(`gateway '${gw.id}': ${url} is standby${urls.length > 1 ? ', try ' + urls[urlIndex] : ''}`);
                delay = (urls.length > 1 && !roundDone) ? gw.reconnectMin : reconnectDelay;
            } else {
                if (wasOnline) {
                    logger.warn(`gateway '${gw.id}': disconnected from the main server (${code}${text ? ' ' + text : ''}), the devices keep running`);
                }
                if (urls.length > 1 && !roundDone) {
                    delay = gw.reconnectMin;
                }
            }
            if (roundDone) {
                if (roundOpened) {
                    reconnectDelay = gw.reconnectMin;
                }
                roundOpened = false;
            }
            reconnectDelay = Math.min(reconnectDelay * 2, gw.reconnectMax);
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(_connect, delay);
        });
    };

    var _send = function (message) {
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(protocol.encode(message));
            return true;
        }
        return false;
    };

    var _onMessage = function (data) {
        const message = protocol.decode(data);
        if (!message) {
            logger.warn(`gateway '${gw.id}': invalid message from the main server`);
            return;
        }
        switch (message.t) {
            case MessageType.CONFIG:
                _onConfig(message);
                break;
            case MessageType.WRITE:
                _onWrite(message);
                break;
            case MessageType.BROWSE:
                _onBrowse(message);
                break;
            default:
                logger.warn(`gateway '${gw.id}': unknown message '${message.t}'`);
        }
    };

    var _onConfig = async function (message) {
        const projects = Array.isArray(message.projects) ? message.projects : [];
        const socket = ws;
        if (message.rev !== configRev) {
            logger.info(`gateway '${gw.id}': config received, ${_countDevices(projects)} devices`);
            configRev = message.rev;
            _writeCache({ rev: message.rev, projects: projects });
            await _applyConfig(projects);
        }
        if (ws === socket && !stopped) {
            online = true;
            _sendSnapshot();
        }
    };

    var _onWrite = async function (message) {
        const entry = devices.get(protocol.deviceKey(message.p, message.d));
        if (!entry || !entry.dev) {
            return _send({ t: MessageType.RESULT, req: message.req, ok: false, error: 'device not running on the gateway' });
        }
        try {
            const result = await entry.dev.setValue(message.tag, message.value);
            _send({ t: MessageType.RESULT, req: message.req, ok: result !== false });
        } catch (err) {
            logger.error(`gateway '${gw.id}': write '${entry.data.name}' ${message.tag} failed: ${err.message || err}`);
            _send({ t: MessageType.RESULT, req: message.req, ok: false, error: `${err.message || err}` });
        }
    };

    var _onBrowse = async function (message) {
        const entry = devices.get(protocol.deviceKey(message.p, message.d));
        if (!entry || !entry.dev) {
            return _send({ t: MessageType.RESULT, req: message.req, ok: false, error: 'device not running on the gateway' });
        }
        try {
            const result = await entry.dev.browse(message.node, () => { });
            _send({ t: MessageType.RESULT, req: message.req, ok: true, value: result });
        } catch (err) {
            _send({ t: MessageType.RESULT, req: message.req, ok: false, error: `${err.message || err}` });
        }
    };

    // --- devices --------------------------------------------------------------------------------

    var _applyConfig = function (projects) {
        applying = applying.then(() => _applyConfigNow(projects)).catch(err => {
            logger.error(`gateway '${gw.id}': apply config failed: ${err.message || err}`);
        });
        return applying;
    };

    var _applyConfigNow = async function (projects) {
        if (stopped) {
            return;
        }
        const desired = new Map();
        projects.forEach(prj => (prj.devices || []).forEach(item => {
            if (item && item.device && item.device.id && item.device.enabled !== false
                && protocol.deviceGateway(item.device) === gw.id) {
                desired.set(protocol.deviceKey(prj.id, item.device.id), { project: prj, device: item.device, security: item.security || null });
            }
        }));
        const stopping = [];
        for (const [key, entry] of devices) {
            const next = desired.get(key);
            if (!next || entry.signature !== _signature(next)) {
                // stopped before the new one starts: a serial port / PLC connection is not shared
                stopping.push(_stopEntry(entry));
                devices.delete(key);
                if (!next) {
                    logger.info(`gateway '${gw.id}': '${entry.data.name}' (project ${entry.project}) removed`);
                }
            }
        }
        await Promise.all(stopping);
        for (const [key, item] of desired) {
            if (!devices.has(key) && !stopped) {
                devices.set(key, _startEntry(item));
            }
        }
    };

    var _signature = function (item) {
        return JSON.stringify([item.device, item.security]);
    };

    var _startEntry = function (item) {
        const device = item.device;
        const events = new EventEmitter();
        const entry = {
            project: item.project.id,
            data: device,
            signature: _signature(item),
            events: events,
            dev: null,
            status: 'connect-off',
            current: {},                // tagId -> [value, ts]
            sent: {},                   // tagId -> serialized value sent
            pending: {},                // tagId -> [value, ts] not sent yet
        };
        const getDeviceProperty = function (query) {
            if (query && query.query === 'security' && query.name === device.id) {
                return Promise.resolve(item.security || undefined);
            }
            return Promise.resolve();
        };
        const runtime = {
            logger: logger,
            settings: deviceSettings,
            events: events,
            plugins: plugins,
            project: { getDeviceProperty: getDeviceProperty },
            scriptsMgr: {
                runScript: () => Promise.reject(new Error('scale scripts are not available on a gateway')),
            },
        };
        events.on('device-value:changed', event => _onDeviceValues(entry, event && event.values));
        events.on('device-status:changed', event => { entry.status = event && event.status; });
        _warnUnsupported(device);
        try {
            const dev = Device.create(device, runtime);
            if (!dev || !dev.start) {
                logger.warn(`gateway '${gw.id}': '${device.name}' (${device.type}) cannot be created, plugin missing?`);
                entry.status = 'connect-failed';
                return entry;
            }
            dev.bindGetProperty(getDeviceProperty);
            dev.bindSaveDaqValue(() => { });     // DAQ is saved by the main server
            entry.dev = dev;
            dev.start();
            logger.info(`gateway '${gw.id}': '${device.name}' (project ${entry.project}) started`);
        } catch (err) {
            logger.error(`gateway '${gw.id}': '${device.name}' start failed: ${err.message || err}`);
            entry.status = 'connect-failed';
        }
        return entry;
    };

    var _stopEntry = async function (entry) {
        entry.events.removeAllListeners();
        if (entry.dev) {
            try {
                await entry.dev.stop();
            } catch (err) {
                logger.warn(`gateway '${gw.id}': '${entry.data.name}' stop failed: ${err.message || err}`);
            }
        }
    };

    var _warnUnsupported = function (device) {
        const tags = Object.values(device.tags || {}).filter(tag => tag && (tag.scaleReadFunction || tag.scaleWriteFunction));
        if (tags.length) {
            logger.warn(`gateway '${gw.id}': '${device.name}' has ${tags.length} tags with scale scripts, not supported on a gateway: raw values are used`);
        }
    };

    var _onDeviceValues = function (entry, values) {
        if (!values) {
            return;
        }
        const now = Date.now();
        for (const tagId in values) {
            const tag = values[tagId];
            const value = tag && tag.value !== undefined ? tag.value : null;
            const serialized = JSON.stringify(value);
            if (entry.sent[tagId] === serialized) {
                continue;
            }
            entry.sent[tagId] = serialized;
            entry.current[tagId] = entry.pending[tagId] = [value, now];
        }
    };

    // --- outgoing -------------------------------------------------------------------------------

    var _flush = function () {
        if (!online) {
            // the snapshot after the reconnection sends the current values
            devices.forEach(entry => { entry.pending = {}; });
            return;
        }
        const items = [];
        devices.forEach(entry => {
            if (Object.keys(entry.pending).length) {
                items.push({ p: entry.project, d: entry.data.id, v: entry.pending });
                entry.pending = {};
            }
        });
        if (items.length) {
            _send({ t: MessageType.VALUES, items: items });
        }
    };

    var _sendSnapshot = function () {
        const items = [];
        devices.forEach(entry => {
            entry.pending = {};
            items.push({ p: entry.project, d: entry.data.id, v: Object.assign({}, entry.current) });
        });
        _send({ t: MessageType.VALUES, snapshot: true, items: items });
        _sendHealth();
    };

    var _sendHealth = function () {
        if (!online) {
            return;
        }
        const items = [];
        devices.forEach(entry => {
            items.push({
                p: entry.project,
                d: entry.data.id,
                status: (entry.dev && entry.dev.getStatus()) || entry.status,
                lastRead: entry.dev ? entry.dev.lastReadTimestamp() : 0,
            });
        });
        if (items.length) {
            _send({ t: MessageType.HEALTH, items: items });
        }
    };

    // --- cache ----------------------------------------------------------------------------------

    var _readCache = function () {
        try {
            if (fs.existsSync(gw.cacheFile)) {
                const cached = JSON.parse(fs.readFileSync(gw.cacheFile, 'utf8'));
                if (cached && cached.gateway === gw.id && Array.isArray(cached.projects)) {
                    return cached;
                }
            }
        } catch (err) {
            logger.warn(`gateway '${gw.id}': cannot read the cached config ${gw.cacheFile}: ${err.message || err}`);
        }
        return null;
    };

    var _writeCache = function (config) {
        try {
            // contains the device credentials: readable by the owner only
            const tmp = gw.cacheFile + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify({ gateway: gw.id, rev: config.rev, projects: config.projects }), { mode: 0o600 });
            fs.renameSync(tmp, gw.cacheFile);
        } catch (err) {
            logger.warn(`gateway '${gw.id}': cannot write the cached config ${gw.cacheFile}: ${err.message || err}`);
        }
    };

    var _countDevices = function (projects) {
        return (projects || []).reduce((count, prj) => count + ((prj.devices || []).length), 0);
    };
}

module.exports = {
    create: function (options) {
        return new GatewayAgent(options);
    },
};
