/**
 * Gateway hub (main server): accepts the WebSocket connections of the gateways on <basePath>/gateway,
 * sends to each one the devices assigned to it (device.gateway, in every project of the store),
 * keeps the last values / status the gateways push and forwards the writes and browse requests.
 *
 * Only the gateway that owns a device (device.gateway === gateway id) may push its values: the hub drops
 * values of devices that are not in the config it sent to that gateway. One connection per gateway id.
 *
 * The GatewayProxy driver (devices/gatewayproxy) is the device of the running project: it subscribes to
 * the hub for (active project id, device id) and gets the values, the status and the connection events.
 */

'use strict';

const crypto = require('crypto');
const WebSocket = require('ws');
const protocol = require('./protocol');
const findValidApiKey = require('../../api/apikeys/find-valid-key');

const { MessageType } = protocol;

const CONFIG_REFRESH_INTERVAL = 15000;  // ms, safety net for the edits the hub is not notified of
const NOTIFY_DEBOUNCE = 500;            // ms
const PING_INTERVAL = 30000;            // ms, terminate a gateway that does not answer the ping
const MAX_PAYLOAD = 16 * 1024 * 1024;
const BACKFILL_SEEN_MAX = 50000;        // backfill samples remembered per gateway to drop the ones sent again
const MAX_PLUGINS = 100;                // plugins kept from a gateway's report (spec 020)
const MAX_TEXT = 500;                   // characters kept of a reported name, version or error

const CloseCode = {
    UNAUTHORIZED: 4401,
    INVALID: 4400,
    DUPLICATE: 4409,
    STANDBY: 4503,                      // high availability: this server is not the active one
    SHUTDOWN: 1001,
};

function GatewayHub() {
    var runtime = null;
    var accepts = () => true;
    var logger = null;
    var wss = null;
    var httpServer = null;
    var upgradeHandler = null;
    var configSource = null;            // async (gatewayId) => { projects: [{ id, name, devices: [{ device, security }] }] }
    var activeProjectSource = null;     // async () => numeric id of the running project
    var activeProjectId = null;         // cache of activeProjectSource
    var refreshTimer = null;
    var notifyTimer = null;
    var pingTimer = null;
    var requestId = 0;
    const gateways = new Map();         // gateway id -> connection
    const entries = new Map();          // deviceKey -> { gateway, values: { tagId: { value, ts } }, status, lastRead, receivedAt }
    const listeners = new Map();        // deviceKey -> Set<fnc(event)>
    const backfillSeen = new Map();     // gateway id -> Set<sample key>, in arrival order (spec 016)

    /**
     * @param {*} _runtime { logger, settings, apiKeys }
     * @param {*} options { server: http(s) server, basePath, configSource, activeProjectSource,
     *                      accepts: () => false on a standby server (docs/specs/004-high-availability) }
     */
    this.init = function (_runtime, options) {
        runtime = _runtime;
        accepts = options.accepts || (() => true);
        logger = runtime.logger;
        configSource = options.configSource || _defaultConfigSource;
        activeProjectSource = options.activeProjectSource || _defaultActiveProjectSource;
        activeProjectId = null;
        wss = new WebSocket.Server({ noServer: true, maxPayload: MAX_PAYLOAD });
        httpServer = options.server;
        const path = (options.basePath || '') + protocol.PATH;
        upgradeHandler = function (req, socket, head) {
            let pathname;
            try {
                pathname = new URL(req.url, 'http://localhost').pathname;
            } catch (err) {
                return;
            }
            if (pathname !== path) {
                return;                 // socket.io, Node-RED, ...
            }
            // Upgrade at once (socket.io destroys the upgrades nobody answered within 1 s) and
            // authenticate on the open socket: nothing is sent before the authentication.
            wss.handleUpgrade(req, socket, head, ws => _onConnection(ws, req));
        };
        httpServer.on('upgrade', upgradeHandler);
        refreshTimer = setInterval(() => _refreshAll(), CONFIG_REFRESH_INTERVAL);
        pingTimer = setInterval(() => _pingAll(), PING_INTERVAL);
        logger.info(`gateway hub listening on ${path}`, true);
    };

    /**
     * Close every gateway connection (this server became standby): they connect to the active one
     */
    this.closeAll = function (reason) {
        for (const conn of Array.from(gateways.values())) {
            conn.ws.close(CloseCode.STANDBY, reason || 'standby');
        }
    };

    this.close = function () {
        clearInterval(refreshTimer);
        clearInterval(pingTimer);
        clearTimeout(notifyTimer);
        refreshTimer = pingTimer = notifyTimer = null;
        if (httpServer && upgradeHandler) {
            httpServer.removeListener('upgrade', upgradeHandler);
        }
        for (const conn of gateways.values()) {
            conn.ws.close(CloseCode.SHUTDOWN, 'server shutdown');
        }
        if (wss) {
            wss.close();
            wss = null;
        }
        backfillSeen.clear();
    };

    /**
     * The project data changed (local edit, other instance, project switch): resend the config to the
     * gateways whose devices changed, and resolve again the running project.
     */
    this.notifyChanged = function () {
        activeProjectId = null;         // at once: a project switch restarts the devices right after
        clearTimeout(notifyTimer);
        notifyTimer = setTimeout(() => {
            notifyTimer = null;
            _refreshAll();
        }, NOTIFY_DEBOUNCE);
    };

    this.getActiveProjectId = async function () {
        if (activeProjectId === null || activeProjectId === undefined) {
            activeProjectId = await activeProjectSource();
        }
        return activeProjectId;
    };

    this.isConnected = function (gatewayId) {
        const conn = gateways.get(gatewayId);
        return !!(conn && conn.ready);
    };

    /**
     * Subscribe to the events of a device: { type: 'values', values: { tagId: { value, ts } } },
     * { type: 'health', status, receivedAt }, { type: 'offline' }. Return the unsubscribe function.
     */
    this.subscribe = function (projectId, deviceId, fnc) {
        const key = protocol.deviceKey(projectId, deviceId);
        if (!listeners.has(key)) {
            listeners.set(key, new Set());
        }
        listeners.get(key).add(fnc);
        return function () {
            const set = listeners.get(key);
            if (set) {
                set.delete(fnc);
                if (!set.size) {
                    listeners.delete(key);
                }
            }
        };
    };

    /**
     * Last values / status pushed for the device, or null
     */
    this.getEntry = function (projectId, deviceId) {
        return entries.get(protocol.deviceKey(projectId, deviceId)) || null;
    };

    /**
     * Write a tag through the gateway that owns the device. Resolve true if the gateway wrote it.
     */
    this.write = async function (gatewayId, projectId, deviceId, tagId, value) {
        const result = await _request(gatewayId, { t: MessageType.WRITE, p: projectId, d: deviceId, tag: tagId, value: value });
        return !!result.ok;
    };

    this.browse = async function (gatewayId, projectId, deviceId, node) {
        const result = await _request(gatewayId, { t: MessageType.BROWSE, p: projectId, d: deviceId, node: node });
        if (!result.ok) {
            throw new Error(result.error || 'browse failed');
        }
        return result.value;
    };

    /**
     * Read a node attribute (OPC UA only) through the gateway that owns the device.
     */
    this.readNodeAttribute = async function (gatewayId, projectId, deviceId, node) {
        const result = await _request(gatewayId, { t: MessageType.ATTRIBUTES, p: projectId, d: deviceId, node: node });
        if (!result.ok) {
            throw new Error(result.error || 'read node attribute failed');
        }
        return result.value;
    };

    /**
     * Connected gateways (for the API)
     */
    this.list = function () {
        const result = [];
        for (const conn of gateways.values()) {
            result.push({
                id: conn.id,
                remote: conn.remote,
                version: conn.version,
                connectedAt: conn.connectedAt,
                ready: conn.ready,
                plugins: conn.plugins || null,          // spec 020, null: an older gateway
                devices: Array.from(conn.assigned).map(key => {
                    const [project, device] = key.split(':');
                    const entry = entries.get(key);
                    return { project: Number(project), device: device, status: entry ? entry.status : null, error: (entry && entry.error) || null };
                }),
            });
        }
        return result;
    };

    // --- connection -----------------------------------------------------------------------------

    var _onConnection = async function (ws, req) {
        const gatewayId = req.headers[protocol.HEADER_GATEWAY_ID];
        const remote = req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress);
        ws.on('error', err => logger.warn(`gateway '${gatewayId}' socket error: ${err.message || err}`));
        if (!protocol.isValidGatewayId(gatewayId)) {
            logger.warn(`gateway connection refused from ${remote}: invalid gateway id`);
            return ws.close(CloseCode.INVALID, 'invalid gateway id');
        }
        if (!accepts()) {
            logger.info(`gateway '${gatewayId}' refused from ${remote}: this server is standby`);
            return ws.close(CloseCode.STANDBY, 'standby');
        }
        try {
            if (!(await _authenticate(req, gatewayId))) {
                logger.warn(`gateway '${gatewayId}' refused from ${remote}: invalid API key`);
                return ws.close(CloseCode.UNAUTHORIZED, 'invalid API key');
            }
        } catch (err) {
            logger.error(`gateway '${gatewayId}' authentication failed: ${err.message || err}`);
            return ws.close(CloseCode.UNAUTHORIZED, 'authentication failed');
        }
        if (ws.readyState !== WebSocket.OPEN) {
            return;
        }
        if (gateways.has(gatewayId)) {
            // a device is read by one gateway only: a second gateway with the same id is refused
            logger.warn(`gateway '${gatewayId}' refused from ${remote}: already connected from ${gateways.get(gatewayId).remote}`);
            return ws.close(CloseCode.DUPLICATE, 'gateway id already connected');
        }
        const conn = {
            id: gatewayId,
            ws: ws,
            remote: remote,
            version: req.headers[protocol.HEADER_VERSION] || null,
            connectedAt: new Date().toISOString(),
            ready: false,               // true after the first config was sent
            rev: null,                  // revision of the config sent
            assigned: new Set(),        // deviceKeys of the config sent
            pending: new Map(),         // request id -> { resolve, timer }
            alive: true,
        };
        gateways.set(gatewayId, conn);
        logger.info(`gateway '${gatewayId}' connected from ${remote}`);
        ws.on('pong', () => { conn.alive = true; });
        ws.on('message', data => _onMessage(conn, data));
        ws.on('close', () => _onClose(conn));
        try {
            await _sendConfig(conn);
        } catch (err) {
            logger.error(`gateway '${gatewayId}' config failed: ${err.message || err}`);
        }
        conn.ready = gateways.get(gatewayId) === conn && ws.readyState === WebSocket.OPEN;
    };

    var _authenticate = async function (req, gatewayId) {
        const apiKey = req.headers[protocol.HEADER_API_KEY];
        if (!runtime.settings || !runtime.settings.secureEnabled) {
            return true;                // like the HTTP API: without security everything is open
        }
        const record = await findValidApiKey(runtime, apiKey);
        if (!record) {
            return false;
        }
        // a key bound to a gateway (record.gateway) is accepted only for that gateway
        if (record.gateway && record.gateway !== gatewayId) {
            logger.warn(`gateway '${gatewayId}': API key bound to gateway '${record.gateway}'`);
            return false;
        }
        return true;
    };

    var _onClose = function (conn) {
        if (gateways.get(conn.id) !== conn) {
            return;
        }
        gateways.delete(conn.id);
        for (const pending of conn.pending.values()) {
            clearTimeout(pending.timer);
            pending.resolve({ ok: false, error: 'gateway disconnected' });
        }
        conn.pending.clear();
        for (const key of conn.assigned) {
            const entry = entries.get(key);
            if (entry && entry.gateway === conn.id) {
                entries.delete(key);
            }
            _emit(key, { type: 'offline' });
        }
        logger.warn(`gateway '${conn.id}' disconnected`);
    };

    var _pingAll = function () {
        for (const conn of gateways.values()) {
            if (!conn.alive) {
                logger.warn(`gateway '${conn.id}' does not answer, terminate`);
                conn.ws.terminate();
                continue;
            }
            conn.alive = false;
            try {
                conn.ws.ping();
            } catch (err) {
                conn.ws.terminate();
            }
        }
    };

    // --- config ---------------------------------------------------------------------------------

    var _refreshAll = function () {
        for (const conn of gateways.values()) {
            _sendConfig(conn).catch(err => logger.error(`gateway '${conn.id}' config refresh failed: ${err.message || err}`));
        }
    };

    var _sendConfig = async function (conn) {
        const config = await configSource(conn.id);
        const projects = (config && config.projects) || [];
        const plugins = (config && Array.isArray(config.plugins)) ? config.plugins : null;
        const rev = crypto.createHash('sha1').update(JSON.stringify(plugins ? { projects, plugins } : projects)).digest('hex');
        if (rev === conn.rev || gateways.get(conn.id) !== conn) {
            return false;
        }
        const assigned = new Set();
        projects.forEach(prj => (prj.devices || []).forEach(item => assigned.add(protocol.deviceKey(prj.id, item.device.id))));
        // devices taken away from the gateway: forget their values
        for (const key of conn.assigned) {
            if (!assigned.has(key)) {
                entries.delete(key);
                _emit(key, { type: 'offline' });
            }
        }
        conn.assigned = assigned;
        conn.rev = rev;
        const message = { t: MessageType.CONFIG, rev: rev, projects: projects, ack: true };
        if (plugins) {
            message.plugins = plugins;  // the gateway installs the ones it is missing (spec 019)
        }
        _send(conn, message);
        logger.info(`gateway '${conn.id}' config sent (${assigned.size} devices in ${projects.filter(p => p.devices.length).length} projects)`, true);
        return true;
    };

    // --- messages -------------------------------------------------------------------------------

    var _onMessage = function (conn, data) {
        const message = protocol.decode(data);
        if (!message) {
            logger.warn(`gateway '${conn.id}' sent an invalid message`);
            return;
        }
        switch (message.t) {
            case MessageType.VALUES:
                _onValues(conn, message, 'values');
                break;
            case MessageType.BACKFILL:
                _onValues(conn, message, 'backfill');
                // the samples are handed to the device proxies: the gateway may delete the chunk
                if (message.seq !== undefined) {
                    _send(conn, { t: MessageType.BACKFILL_ACK, seq: message.seq });
                }
                break;
            case MessageType.HEALTH:
                _onHealth(conn, message);
                break;
            case MessageType.RESULT:
                _onResult(conn, message);
                break;
            default:
                logger.warn(`gateway '${conn.id}' sent an unknown message '${message.t}'`);
        }
    };

    var _ownedEntry = function (conn, item) {
        if (!item || item.p === undefined || typeof item.d !== 'string') {
            return null;
        }
        const key = protocol.deviceKey(item.p, item.d);
        if (!conn.assigned.has(key)) {
            return null;                // not a device of this gateway: dropped
        }
        let entry = entries.get(key);
        if (!entry) {
            entry = { gateway: conn.id, values: {}, status: null, lastRead: 0, receivedAt: 0 };
            entries.set(key, entry);
        }
        return { key, entry };
    };

    var _onValues = function (conn, message, eventType) {
        let dropped = 0;
        (message.items || []).forEach(item => {
            const owned = _ownedEntry(conn, item);
            if (!owned || !item.v || typeof item.v !== 'object') {
                dropped++;
                return;
            }
            const changed = {};
            Object.keys(item.v).forEach(tagId => {
                const sample = item.v[tagId];
                if (Array.isArray(sample)) {
                    // a backfill chunk whose confirmation was lost is sent again: its samples are not stored twice
                    if (eventType === 'backfill' && _backfillSeenBefore(conn.id, owned.key, tagId, sample[1])) {
                        return;
                    }
                    changed[tagId] = { value: sample[0], ts: sample[1] };
                    // backfill samples are history (DAQ only): they never replace the current
                    // values a proxy starts from when it connects
                    if (eventType === 'values') {
                        owned.entry.values[tagId] = changed[tagId];
                    }
                }
            });
            if (eventType === 'backfill' && !Object.keys(changed).length) {
                return;
            }
            _emit(owned.key, { type: eventType, values: changed, snapshot: eventType === 'values' && !!message.snapshot });
        });
        if (dropped) {
            logger.warn(`gateway '${conn.id}' sent values of ${dropped} devices not assigned to it`);
        }
    };

    /**
     * True if this backfill sample (device, tag, timestamp) of the gateway was received before, and remember it:
     * the last BACKFILL_SEEN_MAX samples per gateway, kept across its reconnections (spec 016)
     */
    var _backfillSeenBefore = function (gatewayId, deviceKey, tagId, ts) {
        if (ts === undefined || ts === null) {
            return false;
        }
        let seen = backfillSeen.get(gatewayId);
        if (!seen) {
            seen = new Set();
            backfillSeen.set(gatewayId, seen);
        }
        const key = `${deviceKey}\u0000${tagId}\u0000${ts}`;
        if (seen.has(key)) {
            return true;
        }
        seen.add(key);
        if (seen.size > BACKFILL_SEEN_MAX) {
            seen.delete(seen.values().next().value);    // the oldest
        }
        return false;
    };

    var _onHealth = function (conn, message) {
        const now = Date.now();
        (message.items || []).forEach(item => {
            const owned = _ownedEntry(conn, item);
            if (!owned) {
                return;
            }
            const entry = owned.entry;
            // the main server's clock tells if the reads are fresh: the gateway clock may differ
            if (item.lastRead && item.lastRead !== entry.lastRead) {
                entry.lastRead = item.lastRead;
                entry.receivedAt = now;
            }
            entry.status = item.status || null;
            entry.error = item.error ? String(item.error).slice(0, MAX_TEXT) : null;
            _emit(owned.key, { type: 'health', status: entry.status, receivedAt: entry.receivedAt });
        });
        if (message.plugins && typeof message.plugins === 'object') {
            conn.plugins = _pluginReport(message.plugins);
        }
    };

    /** The plugin state a gateway reports (spec 020), bounded */
    var _pluginReport = function (report) {
        const installed = {};
        Object.entries(report.installed && typeof report.installed === 'object' ? report.installed : {}).slice(0, MAX_PLUGINS)
            .forEach(([name, version]) => { installed[String(name).slice(0, MAX_TEXT)] = String(version).slice(0, MAX_TEXT); });
        const failed = (Array.isArray(report.failed) ? report.failed : []).slice(0, MAX_PLUGINS)
            .filter(item => item && typeof item === 'object')
            .map(item => ({
                name: String(item.name || '').slice(0, MAX_TEXT),
                version: String(item.version || '').slice(0, MAX_TEXT),
                error: String(item.error || '').slice(0, MAX_TEXT),
                time: String(item.time || '').slice(0, 64),
            }));
        return { installed: installed, failed: failed, receivedAt: new Date().toISOString() };
    };

    var _onResult = function (conn, message) {
        const pending = conn.pending.get(message.req);
        if (pending) {
            clearTimeout(pending.timer);
            conn.pending.delete(message.req);
            pending.resolve(message);
        }
    };

    var _request = function (gatewayId, message) {
        return new Promise(resolve => {
            const conn = gateways.get(gatewayId);
            if (!conn || !conn.ready) {
                return resolve({ ok: false, error: 'gateway not connected' });
            }
            if (!conn.assigned.has(protocol.deviceKey(message.p, message.d))) {
                return resolve({ ok: false, error: 'device not assigned to the gateway' });
            }
            const req = ++requestId;
            const timer = setTimeout(() => {
                conn.pending.delete(req);
                resolve({ ok: false, error: 'timeout' });
            }, protocol.REQUEST_TIMEOUT);
            conn.pending.set(req, { resolve, timer });
            _send(conn, Object.assign({ req: req }, message));
        });
    };

    var _send = function (conn, message) {
        if (conn.ws.readyState === WebSocket.OPEN) {
            conn.ws.send(protocol.encode(message));
        }
    };

    var _emit = function (key, event) {
        const set = listeners.get(key);
        if (set) {
            for (const fnc of Array.from(set)) {
                try {
                    fnc(event);
                } catch (err) {
                    logger.error(`gateway hub listener error: ${err.message || err}`);
                }
            }
        }
    };

    // --- default sources (project storage) ------------------------------------------------------

    var _defaultConfigSource = async function (gatewayId) {
        const prjstorage = require('../project/prjstorage');
        const TableType = prjstorage.TableType;
        const result = [];
        const projects = await prjstorage.listProjects();
        for (const prj of projects) {
            const pid = await prjstorage.getProjectId(prj.name);
            if (pid === null || pid === undefined) {
                continue;
            }
            const rows = await prjstorage.getSection(TableType.DEVICES, null, pid);
            const devices = [];
            for (const row of rows) {
                let device;
                try {
                    device = JSON.parse(row.value);
                } catch (err) {
                    continue;
                }
                if (protocol.deviceGateway(device) !== gatewayId) {
                    continue;
                }
                const security = await prjstorage.getSection(TableType.DEVICESSECURITY, device.id, pid);
                devices.push({ device: device, security: security.length ? { name: security[0].name, value: security[0].value } : null });
            }
            // the scale scripts the assigned devices use: the gateway runs them locally (spec 011)
            const scriptIds = new Set();
            devices.forEach(({ device }) => Object.values(device.tags || {}).forEach(tag => {
                if (tag && tag.scaleReadFunction) scriptIds.add(tag.scaleReadFunction);
                if (tag && tag.scaleWriteFunction) scriptIds.add(tag.scaleWriteFunction);
            }));
            let scripts = [];
            if (scriptIds.size) {
                const rows = await prjstorage.getSection(TableType.SCRIPTS, null, pid);
                scripts = rows.map(row => {
                    try { return JSON.parse(row.value); } catch (err) { return null; }
                }).filter(script => script && scriptIds.has(script.id));
            }
            result.push({ id: Number(pid), name: prj.name || '', devices: devices, scripts: scripts });
        }
        // the plugins the assigned devices need, at the version recorded in the project store (spec 019)
        let plugins = [];
        try {
            const types = [];
            result.forEach(prj => prj.devices.forEach(item => types.push(item.device.type)));
            plugins = require('../plugins').requiredBy(types);
        } catch (err) {
            logger.warn(`gateway '${gatewayId}': plugins of the devices not listed: ${err.message || err}`);
        }
        return { projects: result, plugins: plugins };
    };

    var _defaultActiveProjectSource = async function () {
        const prjstorage = require('../project/prjstorage');
        const current = prjstorage.getCurrent();
        const pid = await prjstorage.getProjectId(current ? current.project : '');
        return pid === null || pid === undefined ? null : Number(pid);
    };
}

module.exports = {
    create: function () {
        return new GatewayHub();
    },
    CloseCode: CloseCode,
};
