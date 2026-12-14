/**
 * 'GatewayProxy': the device of the main server for a device read by a gateway (device.gateway = <gateway id>).
 * The real driver runs on the gateway only; this proxy gets the values and the status the gateway pushes
 * through the gateway hub (runtime.gatewayHub), saves them in DAQ like a driver, and forwards the writes
 * (and the OPC UA / BACnet browse) to the gateway.
 * Values arrive already scaled by the gateway driver: they are not scaled again here.
 */
'use strict';

const utils = require('../../utils');
const deviceUtils = require('../device-utils');
const protocol = require('../../gateway/protocol');

// Devices that always run in the main server
const NOT_PROXIED_TYPES = ['FuxaServer', 'internal'];

function GatewayProxy(_data, _logger, _events, _runtime) {
    var runtime = _runtime;
    var data = JSON.parse(JSON.stringify(_data));
    var logger = _logger;
    var events = _events;
    var gatewayId = protocol.deviceGateway(data);
    var connected = false;
    var lastStatus = '';
    var varsValue = {};                 // { id: { id, value, type, daq, changed, timestamp } }
    var lastTimestampValue = 0;         // main server time of the last fresh read reported by the gateway
    var projectId = null;
    var unsubscribe = null;
    var backfillLastSaved = {};         // tagId -> lastDaqSaved while applying a backfill (spec 011)
    var backfillQueue = [];             // backfill events waiting for the DAQ check (spec 019)
    var backfillDraining = false;

    this.init = function () { };

    /**
     * "Connected" when the gateway is connected: subscribe to the device of its project, the one of the
     * project runtime (runtime.projectId) or else the open project
     */
    this.connect = async function () {
        const hub = runtime.gatewayHub;
        if (!hub || !hub.isConnected(gatewayId)) {
            connected = false;
            _emitStatus('connect-error');
            throw `gateway '${gatewayId}' not connected`;
        }
        projectId = (runtime.projectId !== undefined && runtime.projectId !== null)
            ? runtime.projectId : await hub.getActiveProjectId();
        _unsubscribe();
        unsubscribe = hub.subscribe(projectId, data.id, _onEvent);
        connected = true;
        const entry = hub.getEntry(projectId, data.id);
        if (entry) {
            _applyValues(_entryValues(entry));
            if (entry.receivedAt) {
                lastTimestampValue = entry.receivedAt;
            }
            _emitStatus(entry.status || 'connect-ok');
        } else {
            _emitStatus('connect-busy');
        }
        logger.info(`'${data.name}' connected through gateway '${gatewayId}'`, true);
    };

    this.disconnect = function () {
        _unsubscribe();
        connected = false;
        _clearVarsValue();
        _emitStatus('connect-off');
        return Promise.resolve(true);
    };

    /**
     * The gateway pushes the values: nothing to read
     */
    this.polling = function () { };

    this.load = function (_data) {
        data = JSON.parse(JSON.stringify(_data));
        gatewayId = protocol.deviceGateway(data);
        const tags = data.tags || {};
        const loaded = {};
        for (const id in tags) {
            loaded[id] = varsValue[id] || { id: id, value: null };
            loaded[id].type = tags[id].type;
            loaded[id].daq = tags[id].daq;
        }
        varsValue = loaded;
        logger.info(`'${data.name}' data loaded (${Object.keys(tags).length}), read by gateway '${gatewayId}'`, true);
    };

    this.getValues = function () {
        return varsValue;
    };

    this.getValue = function (id) {
        if (varsValue[id]) {
            return { id: id, value: varsValue[id].value, ts: varsValue[id].timestamp || lastTimestampValue };
        }
        return null;
    };

    this.getStatus = function () {
        return lastStatus;
    };

    this.getTagProperty = function (id) {
        if (data.tags && data.tags[id]) {
            return { id: id, name: data.tags[id].name, type: data.tags[id].type, format: data.tags[id].format };
        }
        return null;
    };

    /**
     * Write through the gateway (the gateway driver converts to the raw value)
     */
    this.setValue = async function (tagId, value) {
        if (!data.tags || !data.tags[tagId]) {
            logger.error(`'${data.name}' setValue tag '${tagId}' not found!`);
            return false;
        }
        if (!connected || !runtime.gatewayHub) {
            logger.error(`'${data.name}' setValue '${data.tags[tagId].name}': gateway '${gatewayId}' not connected!`);
            return false;
        }
        const ok = await runtime.gatewayHub.write(gatewayId, projectId, data.id, tagId, value);
        if (ok) {
            logger.info(`'${data.name}' setValue '${data.tags[tagId].name}' to ${value} (gateway '${gatewayId}')`, true, true);
        } else {
            logger.error(`'${data.name}' setValue '${data.tags[tagId].name}' failed on gateway '${gatewayId}'`);
        }
        return ok;
    };

    this.browse = function (node) {
        if (!connected || !runtime.gatewayHub) {
            return Promise.reject(`gateway '${gatewayId}' not connected`);
        }
        return runtime.gatewayHub.browse(gatewayId, projectId, data.id, node);
    };

    this.readAttribute = function (node) {
        if (!connected || !runtime.gatewayHub) {
            return Promise.reject(`gateway '${gatewayId}' not connected`);
        }
        return runtime.gatewayHub.readNodeAttribute(gatewayId, projectId, data.id, node);
    };

    this.isConnected = function () {
        return connected && !!runtime.gatewayHub && runtime.gatewayHub.isConnected(gatewayId);
    };

    this.bindAddDaq = function (fnc) {
        this.addDaq = fnc;
    };
    this.addDaq = null;

    this.bindGetProperty = function () { };

    this.lastReadTimestamp = function () {
        return lastTimestampValue;
    };

    this.getTagDaqSettings = function (tagId) {
        return data.tags && data.tags[tagId] ? data.tags[tagId].daq : null;
    };

    this.setTagDaqSettings = function (tagId, settings) {
        if (data.tags && data.tags[tagId]) {
            utils.mergeObjectsValues(data.tags[tagId].daq, settings);
        }
    };

    // --- hub events -----------------------------------------------------------------------------

    var self = this;

    var _onEvent = function (event) {
        if (event.type === 'values') {
            _applyValues(event.values);
        } else if (event.type === 'backfill') {
            _applyBackfill(event.values);
        } else if (event.type === 'health') {
            if (event.receivedAt) {
                lastTimestampValue = event.receivedAt;
            }
            if (event.status && event.status !== lastStatus) {
                _emitStatus(event.status);
            }
        } else if (event.type === 'offline') {
            connected = false;
            _clearVarsValue();
            _emitStatus('connect-error');
        }
    };

    var _entryValues = function (entry) {
        return entry.values || {};
    };

    /**
     * @param {*} values { tagId: { value, ts } }
     */
    var _applyValues = function (values) {
        const changed = {};
        let count = 0;
        for (const tagId in values) {
            const tag = data.tags ? data.tags[tagId] : null;
            if (!tag) {
                continue;
            }
            const sample = values[tagId];
            const timestamp = sample.ts || Date.now();
            const current = varsValue[tagId] || { id: tagId, value: null, type: tag.type, daq: tag.daq };
            current.changed = !_sameValue(current.value, sample.value);
            current.value = sample.value;
            current.daq = tag.daq;
            current.timestamp = timestamp;
            if (!utils.isNullOrUndefined(sample.value) && deviceUtils.tagDaqToSave(current, timestamp)) {
                changed[tagId] = current;
            }
            current.changed = false;
            varsValue[tagId] = current;
            count++;
        }
        if (!count) {
            return;
        }
        events.emit('device-value:changed', { id: data.id, values: varsValue });
        if (self.addDaq && !utils.isEmptyObject(changed)) {
            self.addDaq(changed, data.name, data.id);
        }
    };

    /**
     * Samples read by the gateway while disconnected (spec 011): written to DAQ only, with
     * their original timestamps; the live variables are never touched, so a backfill that
     * arrives after newer live values cannot regress what the views show. The per-tag DAQ
     * settings are honored over the buffered sequence with a running lastDaqSaved.
     * The events are queued and applied in order, a batch at a time: a sample whose timestamp
     * is already stored in DAQ for the tag is dropped. That covers a chunk sent again after the
     * main server restarted or failed over before it confirmed the chunk (spec 019).
     * @param {*} values { tagId: { value, ts } }
     */
    var _applyBackfill = function (values) {
        if (!self.addDaq || !values) {
            return;
        }
        backfillQueue.push(values);
        if (!backfillDraining) {
            backfillDraining = true;
            _drainBackfill().catch((err) => {
                logger.error(`'${data.name}' backfill failed: ${err && err.message ? err.message : err}`);
            }).then(() => {
                backfillDraining = false;
            });
        }
    };

    var _drainBackfill = async function () {
        await Promise.resolve();        // the events of one chunk arrive synchronously: one batch
        while (backfillQueue.length) {
            const batch = backfillQueue.splice(0, backfillQueue.length);
            const stored = await _storedTimestamps(batch);
            batch.forEach(values => _saveBackfill(values, stored));
        }
    };

    /** tagId -> Set of the timestamps DAQ already has in the time span of the batch */
    var _storedTimestamps = async function (batch) {
        const daqStorage = runtime && runtime.daqStorage;
        const stored = {};
        if (!daqStorage || typeof daqStorage.getNodeValues !== 'function') {
            return stored;
        }
        const spans = {};
        batch.forEach(values => Object.keys(values).forEach(tagId => {
            const tag = data.tags ? data.tags[tagId] : null;
            const ts = values[tagId] ? Number(values[tagId].ts) : NaN;
            if (!tag || !tag.daq || !(tag.daq.enabled || tag.daq.restored) || !Number.isFinite(ts)) {
                return;
            }
            const span = spans[tagId] || (spans[tagId] = { from: ts, to: ts });
            span.from = Math.min(span.from, ts);
            span.to = Math.max(span.to, ts);
        }));
        for (const tagId of Object.keys(spans)) {
            try {
                const rows = await daqStorage.getNodeValues(tagId, spans[tagId].from, spans[tagId].to);
                stored[tagId] = new Set((rows || []).map(row => Number(row && row.dt)));
            } catch (err) {
                // DAQ not readable: the samples are saved (at least once)
                logger.warn(`'${data.name}' backfill: the stored samples of '${tagId}' are not readable, the samples are saved: ${err && err.message ? err.message : err}`);
            }
        }
        return stored;
    };

    var _saveBackfill = function (values, stored) {
        const changed = {};
        Object.keys(values).forEach(tagId => {
            const tag = data.tags ? data.tags[tagId] : null;
            const sample = values[tagId];
            if (!tag || !tag.daq || !(tag.daq.enabled || tag.daq.restored) || !sample
                || utils.isNullOrUndefined(sample.value)) {
                return;
            }
            if (stored[tagId] && stored[tagId].has(Number(sample.ts))) {
                return;                 // already in DAQ
            }
            const lastSaved = backfillLastSaved[tagId] !== undefined
                ? backfillLastSaved[tagId] : (tag.daq.lastDaqSaved || 0);
            const view = {
                id: tagId,
                value: sample.value,
                type: tag.type,
                daq: Object.assign({}, tag.daq, { lastDaqSaved: lastSaved }),
                changed: true            // the agent buffers value changes only
            };
            if (deviceUtils.tagDaqToSave(view, sample.ts || Date.now())) {
                backfillLastSaved[tagId] = view.daq.lastDaqSaved;
                changed[tagId] = view;
            }
        });
        if (!utils.isEmptyObject(changed)) {
            self.addDaq(changed, data.name, data.id);
        }
    };

    var _sameValue = function (a, b) {
        if (a === b) {
            return true;
        }
        if (a && b && typeof a === 'object' && typeof b === 'object') {
            return JSON.stringify(a) === JSON.stringify(b);
        }
        return false;
    };

    var _clearVarsValue = function () {
        backfillLastSaved = {};
        for (const id in varsValue) {
            varsValue[id].value = null;
        }
        events.emit('device-value:changed', { id: data.id, values: varsValue });
    };

    var _unsubscribe = function () {
        if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
        }
    };

    var _emitStatus = function (status) {
        lastStatus = status;
        events.emit('device-status:changed', { id: data.id, status: status });
    };
}

/**
 * True when the main server must read the device through its gateway
 */
function isProxied(data, runtime) {
    if (!protocol.deviceGateway(data) || NOT_PROXIED_TYPES.indexOf(data.type) >= 0) {
        return false;
    }
    return !(runtime && runtime.settings && runtime.settings.role === 'gateway');
}

module.exports = {
    init: function () { },
    create: function (data, logger, events, manager, runtime) {
        return new GatewayProxy(data, logger, events, runtime);
    },
    isProxied: isProxied,
};
