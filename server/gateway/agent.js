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
const MyScriptModule = require('../runtime/scripts/msm');
const { AsyncLocalStorage } = require('async_hooks');

const { MessageType } = protocol;

const LONG_RETRY = 60000;               // ms, after a refused authentication / id
const PLUGIN_RETRY_DELAY = 60000;       // ms, a plugin that failed to install is tried again after it (spec 020)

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
    // plugins (spec 020): the local list of the settings, the last list of the main server (or the cache),
    // the state reported to the main server in the health message
    const localPlugins = Array.isArray(gw.plugins) ? gw.plugins : [];
    var serverPlugins = [];
    var pluginReport = null;
    var reportDirty = false;
    const versionWarned = new Set();
    const urls = (Array.isArray(gw.urls) && gw.urls.length) ? gw.urls : [gw.url];
    var urlIndex = 0;                   // the server URL in use (failover between the URLs of a group)
    var roundOpened = false;            // a connection opened since the round over the URLs started
    var applying = Promise.resolve();   // configs are applied one after the other
    var backfillBuffer = [];            // VALUES items read while disconnected (spec 011)
    var backfillSamples = 0;
    var backfillOverflowWarned = false;
    var backfillPersistWarned = false;
    const backfillFile = gw.backfillFile || '';
    var backfillAck = false;            // the server confirms backfill chunks (config.ack)
    var backfillSeq = 0;
    var backfillInFlight = new Map();   // seq -> items sent and not confirmed yet

    // the device drivers see a runtime with only what they need: role 'gateway' disables the proxy
    const deviceSettings = Object.assign(Object.create(settings), { role: 'gateway', daqEnabled: false });
    // scale scripts (spec 011): definitions arrive in the config, executed by the same script
    // module as on the main server; one runner per project (script names may repeat across
    // projects with different code, and the script module keys scripts by name)
    const scaleRunners = new Map();     // projectId -> { runner, ready }

    // device-backed system functions for scale scripts (spec 014): the gateway has the real
    // devices locally, so $getTag/$setTag &co. work on them; the main-server-only ones
    // ($setView, $sendMessage, alarms, historical tags) stay unavailable on a gateway
    // Lookups stay inside the script's project: device ids are unique only inside a project,
    // and a project copied to a new name keeps its device and tag ids, so a search over all
    // the gateway's devices could read or write another project's device. The script module
    // installs the system functions on `global` (one set for every runner), so the project
    // comes from the async context of the running scale script, which survives its awaits.
    const scaleContext = new AsyncLocalStorage();      // store: project id of the running script
    const _scriptProject = () => scaleContext.getStore();
    var _findEntryByTag = function (projectId, tagId) {
        for (const entry of devices.values()) {
            if (entry.project === projectId && entry.dev && entry.dev.getTagProperty && entry.dev.getTagProperty(tagId)) {
                return entry;
            }
        }
        return null;
    };
    var _findEntryByName = function (projectId, name) {
        for (const entry of devices.values()) {
            if (entry.project === projectId && (entry.data.name === name || entry.data.id === name)) {
                return entry;
            }
        }
        return null;
    };
    const sysFunctions = {
        $getTag: function (tagId, fully) {
            const entry = _findEntryByTag(_scriptProject(), tagId);
            if (!entry || !entry.dev || !entry.dev.getValue) {
                return null;
            }
            const value = entry.dev.getValue(tagId);
            if (!value) {
                return null;
            }
            return fully ? value : (typeof value === 'object' ? value.value : value);
        },
        $setTag: async function (tagId, value) {
            const entry = _findEntryByTag(_scriptProject(), tagId);
            if (!entry || !entry.dev) {
                return null;
            }
            return entry.dev.setValue(tagId, value);
        },
        $getTagId: function (tagName, deviceName) {
            const entry = _findEntryByName(_scriptProject(), deviceName);
            if (!entry) {
                return null;
            }
            const tag = Object.values(entry.data.tags || {}).find(t => t && t.name === tagName);
            return tag ? tag.id : null;
        },
        $getDevice: function (deviceName, asInterface) {
            const entry = _findEntryByName(_scriptProject(), deviceName);
            if (!entry || !entry.dev) {
                return null;
            }
            return (asInterface && entry.dev.getComm) ? entry.dev.getComm() : entry.dev;
        },
        $getDeviceProperty: function (deviceName) {
            const entry = _findEntryByName(_scriptProject(), deviceName);
            return entry ? entry.data.property : null;
        },
        $setDeviceProperty: async function (deviceName, property) {
            const entry = _findEntryByName(_scriptProject(), deviceName);
            if (!entry) {
                return null;
            }
            entry.data.property = property;
            const key = protocol.deviceKey(entry.project, entry.data.id);
            await _stopEntry(entry);
            devices.delete(key);
            devices.set(key, _startEntry({ project: { id: entry.project }, device: entry.data, security: entry.security }));
            return null;
        },
        $enableDevice: async function (deviceName, enable) {
            const entry = _findEntryByName(_scriptProject(), deviceName);
            if (!entry) {
                return null;
            }
            enable = (typeof enable === 'string') ? enable === 'true' : Boolean(enable);
            entry.data.enabled = enable;
            if (entry.dev) {
                if (enable) {
                    entry.dev.start();
                } else {
                    await entry.dev.stop();
                }
            }
            return null;
        }
    };

    var _runnerFor = function (projectId) {
        let rec = scaleRunners.get(projectId);
        if (!rec) {
            rec = { runner: MyScriptModule.create(new EventEmitter(), logger), ready: false };
            rec.runner.init(sysFunctions);
            scaleRunners.set(projectId, rec);
        }
        return rec;
    };

    var _loadScaleScripts = function (projects) {
        const seen = new Set();
        (projects || []).forEach(prj => {
            const byId = {};
            (prj.scripts || []).forEach(script => {
                if (script && script.id && script.name && script.code && !byId[script.id]) {
                    byId[script.id] = Object.assign({}, script, { parameters: script.parameters || [] });
                }
            });
            const rec = _runnerFor(prj.id);
            seen.add(prj.id);
            try {
                rec.runner.loadScripts(byId);
                rec.ready = true;
            } catch (err) {
                rec.ready = false;
                logger.error(`gateway '${gw.id}': load scale scripts of project ${prj.id} failed: ${err.message || err}`);
            }
        });
        scaleRunners.forEach((rec, projectId) => {
            if (!seen.has(projectId)) {
                scaleRunners.delete(projectId);
            }
        });
    };

    this.start = function () {
        stopped = false;
        _loadBackfill();
        const cached = _readCache();
        if (cached) {
            logger.info(`gateway '${gw.id}': start the ${_countDevices(cached.projects)} devices of the cached config`);
            // the local and the cached plugin lists are installed first (spec 020)
            _applyConfig(cached.projects, Array.isArray(cached.plugins) ? cached.plugins : []);
            configRev = cached.rev;
        } else {
            _applyConfig(null, undefined);      // the local plugin list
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
        backfillBuffer = [];
        backfillSamples = 0;
        backfillInFlight.clear();
        await Promise.all(Array.from(devices.values()).map(_stopEntry));
        devices.clear();
    };

    this.isOnline = function () {
        return online;
    };

    /** The plugin state reported to the main server (spec 020) */
    this.getPluginReport = function () {
        return pluginReport;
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
            // chunks without confirmation stay in the buffer and are sent again
            backfillInFlight.clear();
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
            case MessageType.BACKFILL_ACK:
                _onBackfillAck(message);
                break;
            case MessageType.WRITE:
                _onWrite(message);
                break;
            case MessageType.BROWSE:
                _onBrowse(message);
                break;
            case MessageType.ATTRIBUTES:
                _onAttributes(message);
                break;
            default:
                logger.warn(`gateway '${gw.id}': unknown message '${message.t}'`);
        }
    };

    var _onConfig = async function (message) {
        const projects = Array.isArray(message.projects) ? message.projects : [];
        const socket = ws;
        const pluginList = Array.isArray(message.plugins) ? message.plugins : [];
        backfillAck = message.ack === true;
        reportDirty = true;                 // a new connection: the plugin state is sent again
        if (message.rev !== configRev) {
            logger.info(`gateway '${gw.id}': config received, ${_countDevices(projects)} devices`);
            configRev = message.rev;
            _writeCache({ rev: message.rev, projects: projects, plugins: pluginList });
            await _applyConfig(projects, pluginList);
        } else {
            // same config (reconnection, restart from the cache): the missing plugins are tried again
            // (spec 020), without holding up the snapshot
            _applyConfig(null, pluginList);
        }
        if (ws === socket && !stopped) {
            online = true;
            _sendBackfill();            // buffered samples first (DAQ), then the current values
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

    var _onAttributes = async function (message) {
        const entry = devices.get(protocol.deviceKey(message.p, message.d));
        if (!entry || !entry.dev) {
            return _send({ t: MessageType.RESULT, req: message.req, ok: false, error: 'device not running on the gateway' });
        }
        try {
            if (typeof entry.dev.readNodeAttribute !== 'function') {
                throw new Error('Read Node attribute not supported!');
            }
            const result = await entry.dev.readNodeAttribute(message.node);
            _send({ t: MessageType.RESULT, req: message.req, ok: true, value: result });
        } catch (err) {
            _send({ t: MessageType.RESULT, req: message.req, ok: false, error: `${err.message || err}` });
        }
    };

    // --- devices --------------------------------------------------------------------------------

    /**
     * Install the plugins, then apply the devices of projects (null: only start again the devices that
     * had no driver). pluginList: the main server's list (undefined: keep the last one).
     */
    var _applyConfig = function (projects, pluginList) {
        if (pluginList !== undefined) {
            serverPlugins = Array.isArray(pluginList) ? pluginList : [];
        }
        applying = applying.then(() => _ensurePlugins())
            .then(installed => projects ? _applyConfigNow(projects, installed) : _restartWithoutDriver(installed))
            .catch(err => {
                logger.error(`gateway '${gw.id}': apply config failed: ${err.message || err}`);
            });
        return applying;
    };

    /**
     * The local plugin list (spec 020) and the plugins the main server lists for the devices of this
     * gateway (spec 019), one entry per name, the local one first
     */
    var _mergedPlugins = function () {
        const merged = new Map();
        localPlugins.forEach(entry => merged.set(entry.name, { name: entry.name, version: entry.version }));
        serverPlugins.forEach(entry => {
            if (!entry || typeof entry.name !== 'string') {
                return;
            }
            const local = merged.get(entry.name);
            if (!local) {
                merged.set(entry.name, { name: entry.name, version: entry.version });
            } else if (local.version !== entry.version) {
                const key = `${entry.name}@${local.version}/${entry.version}`;
                if (!versionWarned.has(key)) {
                    versionWarned.add(key);
                    logger.warn(`gateway '${gw.id}': plugin '${entry.name}' is ${local.version} in the local list and ${entry.version} for the main server: ${local.version} is used`);
                }
            }
        });
        return Array.from(merged.values());
    };

    /**
     * The missing plugins of the merged list are installed and loaded before the devices start; one that
     * failed is tried again at most once a minute (spec 020). Resolves true when one got installed.
     */
    var _ensurePlugins = async function () {
        const list = _mergedPlugins();
        let installed = false;
        if (!stopped && list.length && plugins && typeof plugins.ensureInstalled === 'function') {
            const result = await plugins.ensureInstalled(list, { retryDelayMs: PLUGIN_RETRY_DELAY });
            if (result && result.installed && result.installed.length) {
                installed = true;
                logger.info(`gateway '${gw.id}': plugins installed: ${result.installed.join(', ')}`);
            }
            if (result && result.missing && result.missing.length) {
                logger.warn(`gateway '${gw.id}': plugins not installed: ${result.missing.join(', ')}`);
            }
        }
        _updatePluginReport(list);
        return installed;
    };

    var _updatePluginReport = function (list) {
        if (!plugins || typeof plugins.status !== 'function') {
            return;
        }
        try {
            const report = plugins.status(list);
            if (JSON.stringify(report) !== JSON.stringify(pluginReport)) {
                pluginReport = report;
                reportDirty = true;
            }
        } catch (err) {
            logger.warn(`gateway '${gw.id}': plugin state not available: ${err.message || err}`);
        }
    };

    /** After a plugin got installed: the devices created without their driver are created again */
    var _restartWithoutDriver = async function (installed) {
        if (!installed || stopped) {
            return;
        }
        for (const [key, entry] of Array.from(devices.entries())) {
            if (!entry.dev && !stopped) {
                await _stopEntry(entry);
                devices.set(key, _startEntry(entry.item));
            }
        }
    };

    var _applyConfigNow = async function (projects, retryWithoutDriver) {
        if (stopped) {
            return;
        }
        _loadScaleScripts(projects);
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
            if (!next || entry.signature !== _signature(next) || (retryWithoutDriver && !entry.dev)) {
                // stopped before the new one starts: a serial port / PLC connection is not shared
                stopping.push(_stopEntry(entry));
                devices.delete(key);
                if (!next) {
                    logger.info(`gateway '${gw.id}': '${entry.data.name}' (project ${entry.project}) removed`);
                }
            }
        }
        // buffered samples of devices that are no longer assigned are dropped
        const filtered = backfillBuffer.filter(item => desired.has(protocol.deviceKey(item.p, item.d)));
        if (filtered.length !== backfillBuffer.length) {
            backfillBuffer = filtered;
            backfillSamples = backfillBuffer.reduce((total, item) => total + _bufferSamples(item), 0);
            _persistBackfill();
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
            item: item,
            error: null,                // why the device has no driver (spec 020, health)
            project: item.project.id,
            data: device,
            security: item.security || null,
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
                // scale scripts only: the definitions sent in the config, run by this project's runner
                runScript: (script) => {
                    const rec = scaleRunners.get(item.project.id);
                    if (!rec || !rec.ready) {
                        return Promise.reject(new Error('scale scripts not loaded on the gateway'));
                    }
                    // the system functions resolve their devices in this project only
                    return Promise.resolve(scaleContext.run(item.project.id, () => rec.runner.runScript(script)));
                },
            },
        };
        events.on('device-value:changed', event => _onDeviceValues(entry, event && event.values));
        events.on('device-status:changed', event => { entry.status = event && event.status; });
        try {
            const dev = Device.create(device, runtime);
            if (!dev || !dev.start) {
                entry.error = _driverError(device);
                logger.warn(`gateway '${gw.id}': '${device.name}' (${device.type}) cannot be created: ${entry.error}`);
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
            if (!entry.dev) {
                entry.error = `start failed: ${err.message || err}`;
            }
        }
        return entry;
    };

    /** 'driver not available', with the plugin of the device type and its install error when known */
    var _driverError = function (device) {
        let text = 'driver not available';
        try {
            const needed = plugins && typeof plugins.requiredBy === 'function' ? plugins.requiredBy([device.type]) : [];
            if (needed && needed.length) {
                const name = needed[0].name;
                const failed = pluginReport && (pluginReport.failed || []).find(item => item.name === name);
                text += `: plugin '${name}' not installed${failed && failed.error ? ` (${failed.error})` : ''}`;
            }
        } catch (err) {
            // the plain text
        }
        return text;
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

    var _bufferSamples = function (item) {
        return Object.keys(item.v || {}).length;
    };

    // persisted backfill (spec 012): one JSON item per line, survives a gateway restart;
    // truncated after a successful send, rewritten when items are dropped or filtered out
    var _persistBackfill = function () {
        if (!backfillFile) {
            return;
        }
        try {
            const tmp = backfillFile + '.tmp';
            fs.writeFileSync(tmp, backfillBuffer.map(item => JSON.stringify(item)).join('\n') + (backfillBuffer.length ? '\n' : ''), { mode: 0o600 });
            fs.renameSync(tmp, backfillFile);
        } catch (err) {
            if (!backfillPersistWarned) {
                backfillPersistWarned = true;
                logger.warn(`gateway '${gw.id}': cannot persist the backfill buffer in ${backfillFile}: ${err.message || err} (in-memory only)`);
            }
        }
    };

    var _appendBackfill = function (item) {
        if (!backfillFile) {
            return;
        }
        try {
            fs.appendFileSync(backfillFile, JSON.stringify(item) + '\n', { mode: 0o600 });
        } catch (err) {
            if (!backfillPersistWarned) {
                backfillPersistWarned = true;
                logger.warn(`gateway '${gw.id}': cannot persist the backfill buffer in ${backfillFile}: ${err.message || err} (in-memory only)`);
            }
        }
    };

    var _loadBackfill = function () {
        if (!backfillFile || !fs.existsSync(backfillFile)) {
            return;
        }
        try {
            const lines = fs.readFileSync(backfillFile, 'utf8').split('\n');
            lines.forEach(line => {
                if (!line.trim()) {
                    return;
                }
                try {
                    const item = JSON.parse(line);
                    if (item && item.v && typeof item.v === 'object') {
                        backfillBuffer.push(item);
                        backfillSamples += _bufferSamples(item);
                    }
                } catch (err) { /* corrupted line: skipped */ }
            });
            while (backfillSamples > gw.backfillMax && backfillBuffer.length) {
                backfillSamples -= _bufferSamples(backfillBuffer.shift());
            }
            if (backfillBuffer.length) {
                logger.info(`gateway '${gw.id}': loaded ${backfillSamples} buffered samples from the previous run`);
            }
        } catch (err) {
            logger.warn(`gateway '${gw.id}': cannot read the backfill buffer ${backfillFile}: ${err.message || err}`);
        }
    };

    var _bufferItem = function (item) {
        backfillBuffer.push(item);
        backfillSamples += _bufferSamples(item);
        _appendBackfill(item);
        let droppedAny = false;
        while (backfillSamples > gw.backfillMax && backfillBuffer.length) {
            const dropped = backfillBuffer.shift();
            backfillSamples -= _bufferSamples(dropped);
            droppedAny = true;
            if (!backfillOverflowWarned) {
                backfillOverflowWarned = true;
                logger.warn(`gateway '${gw.id}': backfill buffer full (${gw.backfillMax} samples), oldest samples are dropped`);
            }
        }
        if (droppedAny) {
            _persistBackfill();
        }
    };

    var _sendBackfill = function () {
        if (!backfillBuffer.length) {
            return;
        }
        let chunk = [];
        let chunkSamples = 0;
        let sentSamples = 0;
        const sendChunk = () => {
            if (chunk.length) {
                if (backfillAck) {
                    const seq = ++backfillSeq;
                    backfillInFlight.set(seq, chunk);
                    _send({ t: MessageType.BACKFILL, items: chunk, seq: seq });
                } else {
                    _send({ t: MessageType.BACKFILL, items: chunk });
                }
                chunk = [];
                chunkSamples = 0;
            }
        };
        // a config change while online sends again: skip the chunks waiting for confirmation
        const inFlight = new Set();
        backfillInFlight.forEach(items => items.forEach(item => inFlight.add(item)));
        backfillBuffer.forEach(item => {
            if (inFlight.has(item)) {
                return;
            }
            const samples = _bufferSamples(item);
            if (chunkSamples + samples > 500) {
                sendChunk();
            }
            chunk.push(item);
            chunkSamples += samples;
            sentSamples += samples;
        });
        sendChunk();
        if (sentSamples) {
            logger.info(`gateway '${gw.id}': backfill of ${sentSamples} buffered samples sent`);
        }
        if (backfillAck) {
            return;                 // each chunk is deleted when the server confirms it
        }
        // server without confirmations: the samples are deleted once sent (at most once)
        backfillBuffer = [];
        backfillSamples = 0;
        backfillOverflowWarned = false;
        _persistBackfill();        // truncate the file: the samples are on the main server now
    };

    var _onBackfillAck = function (message) {
        const chunk = backfillInFlight.get(message.seq);
        if (!chunk) {
            return;
        }
        backfillInFlight.delete(message.seq);
        const confirmed = new Set(chunk);
        backfillBuffer = backfillBuffer.filter(item => !confirmed.has(item));
        backfillSamples = backfillBuffer.reduce((total, item) => total + _bufferSamples(item), 0);
        if (!backfillBuffer.length) {
            backfillOverflowWarned = false;
        }
        _persistBackfill();
    };

    var _flush = function () {
        const items = [];
        devices.forEach(entry => {
            if (Object.keys(entry.pending).length) {
                items.push({ p: entry.project, d: entry.data.id, v: entry.pending });
                entry.pending = {};
            }
        });
        if (!items.length) {
            return;
        }
        if (!online) {
            // disconnected: keep the samples for the backfill after the reconnection
            items.forEach(_bufferItem);
            return;
        }
        _send({ t: MessageType.VALUES, items: items });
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
            const item = {
                p: entry.project,
                d: entry.data.id,
                status: (entry.dev && entry.dev.getStatus()) || entry.status,
                lastRead: entry.dev ? entry.dev.lastReadTimestamp() : 0,
            };
            if (!entry.dev && entry.error) {
                item.error = entry.error;
            }
            items.push(item);
        });
        const message = { t: MessageType.HEALTH, items: items };
        if (reportDirty && pluginReport) {
            message.plugins = pluginReport;     // spec 020: when changed and after a (re)connection
            reportDirty = false;
        }
        if (items.length || message.plugins) {
            _send(message);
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
            fs.writeFileSync(tmp, JSON.stringify({ gateway: gw.id, rev: config.rev, projects: config.projects, plugins: config.plugins || [] }), { mode: 0o600 });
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
