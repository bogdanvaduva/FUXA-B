/**
 * Bus devices facade (docs/specs/021-horizontal-scaling, design §4.4, ADR-004): on a front server it stands
 * in for the devices manager of a project (runtime/devices/index.js, same exports). Reads come from the
 * value cache fed by the bus and from the project definition; commands go over the bus to the node that
 * owns the device (its shard), or to the local devices manager when this node owns it (role both).
 *
 * The permission checks of the devices manager are kept: they run here, on the front, in the user's
 * context, before a command is sent; the worker trusts the bus (FR-28).
 */

'use strict';

const tagPermissionModule = require('../devices/tag-permission');
const { busError } = require('./bus');

/**
 * @param {*} options {
 *   bus,
 *   projectId: number | () => number,
 *   values: front values (runtime/scale/values.js createFront),
 *   ownerOf: (projectId, deviceId) => node | null       // the shard owner (stage 3)
 *   refreshOwners: async () => void                      // refresh the owners, once before a no-owner answer
 *   local: (projectId, deviceId) => devices manager | null  // this node owns the device (role both)
 *   fallback: devices manager of this node, not started  // probes without a device (security modes, Ethernet/IP)
 *   tagPermission: instance (default: a new one),
 *   timeoutMs, logger
 * }
 */
function create(options) {
    const tagPermission = options.tagPermission || tagPermissionModule.create();
    const statuses = new Map();         // deviceId -> status (device-status events)
    var runtime = null;
    var tagIndex = new Map();           // tagId -> deviceId

    const projectId = () => (typeof options.projectId === 'function' ? options.projectId() : options.projectId);
    const log = (level, message) => {
        const logger = options.logger || (runtime && runtime.logger);
        logger && typeof logger[level] === 'function' && logger[level](message);
    };

    function init(_runtime) {
        runtime = _runtime;
        tagPermission.init(_runtime);
    }

    function _definitions() {
        try {
            return (runtime && runtime.project && runtime.project.getDevices()) || {};
        } catch (err) {
            return {};
        }
    }

    function _deviceByName(name) {
        try {
            if (runtime && runtime.project && typeof runtime.project.getDevice === 'function') {
                return runtime.project.getDevice(name);
            }
        } catch (err) {
            log('error', `bus-devices: ${err && err.message || err}`);
        }
        return Object.values(_definitions()).find(d => d && (d.name === name || d.id === name)) || null;
    }

    /**
     * Rebuild the tag index and the tag permissions from the project definition
     */
    function _rebuild() {
        const definitions = Object.assign({}, _definitions());
        try {
            const server = runtime && runtime.project && typeof runtime.project.getServer === 'function' ? runtime.project.getServer() : null;
            if (server && !definitions[server.id]) {
                definitions[server.id] = server;
            }
        } catch (err) {
            // no server device
        }
        const index = new Map();
        for (const [id, device] of Object.entries(definitions)) {
            for (const tagId of Object.keys((device && device.tags) || {})) {
                index.set(tagId, id);
            }
        }
        tagIndex = index;
        try {
            tagPermission.rebuild(definitions);
        } catch (err) {
            log('error', 'bus-devices.rebuild-tag-permissions: ' + err);
        }
    }

    function _tagDefinition(tagId) {
        const deviceId = tagIndex.get(tagId);
        const device = deviceId !== undefined ? _definitions()[deviceId] : null;
        return device && device.tags ? device.tags[tagId] : null;
    }

    /**
     * Run fn on the device's owner: locally when this node owns it, else as a command over the bus
     */
    async function _command(deviceId, type, fn, args) {
        const pid = projectId();
        const local = options.local ? options.local(pid, deviceId) : null;
        if (local && typeof local[fn] === 'function') {
            return local[fn](...args);
        }
        let owner = options.ownerOf ? options.ownerOf(pid, deviceId) : null;
        if (!owner && options.refreshOwners) {
            // the shard may have moved since the last refresh of the owners
            await options.refreshOwners();
            owner = options.ownerOf(pid, deviceId);
        }
        if (!owner) {
            throw busError('no-owner', `no server runs the device ${deviceId}`);
        }
        return options.bus.sendCommand(owner, { type, projectId: pid, deviceId, fn, args }, { timeoutMs: options.timeoutMs });
    }

    // ---- lifecycle: no devices run on a front ----

    function start() {
        _rebuild();
        return Promise.resolve();
    }

    function stop() {
        return Promise.resolve(true);
    }

    function load() {
        _rebuild();
    }

    function loadDevice() {
        _rebuild();
        return true;
    }

    function update() {
        _rebuild();
    }

    function updateDevice() {
        _rebuild();
    }

    function removeDevice(device) {
        if (device && device.id !== undefined) {
            statuses.delete(device.id);
        }
        _rebuild();
    }

    function isWoking() {
        return false;
    }

    // ---- reads ----

    function getDevicesStatus() {
        const result = {};
        statuses.forEach((status, id) => { result[id] = status; });
        return result;
    }

    function getDevicesValues() {
        return options.values.getDevicesValues(projectId());
    }

    function getDeviceValue(deviceId, tagId) {
        if (!tagPermission.canReadInContext(tagId)) {
            return null;
        }
        const tag = options.values.getTag(projectId(), tagId);
        if (!tag || String(tag.deviceId) !== String(deviceId)) {
            return null;
        }
        return _plain(tag);
    }

    function getTagValue(tagId, fully) {
        if (!tagPermission.canReadInContext(tagId)) {
            log('debug', `devices.get-tag-value: read not authorized for '${tagId}'`);
            return null;
        }
        const tag = options.values.getTag(projectId(), tagId);
        if (!tag) {
            return null;
        }
        return fully ? _plain(tag) : tag.value;
    }

    function getDeviceIdFromTag(tagId) {
        const id = tagIndex.get(tagId);
        return id === undefined ? null : id;
    }

    function getTagFormat(tagId) {
        const tag = _tagDefinition(tagId);
        return tag ? tag.format : null;
    }

    function getTagId(tagName, deviceName) {
        const definitions = _definitions();
        for (const id in definitions) {
            if (!deviceName || definitions[id].name === deviceName) {
                const tag = Object.values(definitions[id].tags || {}).find(t => t.name === tagName);
                if (tag) {
                    return tag.id;
                }
            }
        }
        return null;
    }

    function getTagDaqSettings(tagId) {
        if (!tagPermission.canReadInContext(tagId)) {
            return null;
        }
        const tag = _tagDefinition(tagId);
        return tag ? (tag.daq || null) : null;
    }

    function getDeviceProperty(deviceName) {
        const device = _deviceByName(deviceName);
        if (device && !tagPermission.canReadDeviceInContext(device.id)) {
            log('debug', `devices.getDeviceProperty: not authorized for '${deviceName}'`);
            return null;
        }
        return device ? device.property : null;
    }

    /**
     * The driver object does not cross the bus: not available on a front server
     */
    function getDevice(deviceName) {
        log('debug', `devices.getDevice: '${deviceName}' runs on a worker, its driver is not available here`);
        return null;
    }

    async function getHistoricalTags(tagIds, fromTs, toTs) {
        if (isNaN(toTs) || isNaN(fromTs) || toTs < fromTs) {
            throw `Incorect Date Format ${fromTs} - ${toTs}`;
        }
        const daq = runtime && runtime.daqStorage;
        const unauthorized = tagPermission.isActive() && Array.isArray(tagIds) ? tagIds.map(id => !tagPermission.canReadInContext(id)) : null;
        if (unauthorized && unauthorized.some(Boolean)) {
            const authorized = tagIds.filter((id, i) => !unauthorized[i]);
            if (!authorized.length) {
                return tagIds.map(() => []);
            }
            const res = await daq.getNodesValues(authorized, fromTs, toTs);
            let pos = 0;
            return tagIds.map((id, i) => unauthorized[i] ? [] : res[pos++]);
        }
        return daq.getNodesValues(tagIds, fromTs, toTs);
    }

    // ---- commands ----

    async function setTagValue(tagId, value) {
        if (!tagPermission.canWriteInContext(tagId)) {
            log('debug', `devices.set-tag-value: write not authorized for '${tagId}'`);
            return null;
        }
        const deviceId = getDeviceIdFromTag(tagId);
        if (deviceId === null) {
            return null;
        }
        return _command(deviceId, 'write', 'setTagValue', [tagId, value]);
    }

    async function setDeviceValue(deviceId, tagId, value, fnc) {
        if (!tagPermission.canWriteInContext(tagId)) {
            log('debug', `devices.set-device-value: write not authorized for '${tagId}'`);
            return false;
        }
        return _command(deviceId, 'write', 'setDeviceValue', fnc === undefined ? [deviceId, tagId, value] : [deviceId, tagId, value, fnc]);
    }

    function browseDevice(deviceId, node) {
        return _command(deviceId, 'browse', 'browseDevice', [deviceId, node]);
    }

    function browseForDevices(deviceId, node) {
        if (deviceId === undefined || deviceId === null || !_definitions()[deviceId]) {
            if (options.fallback) {
                return options.fallback.browseForDevices(deviceId, node);
            }
            return Promise.reject(busError('no-owner', 'no device to browse'));
        }
        return _command(deviceId, 'browse', 'browseForDevices', [deviceId, node]);
    }

    function readNodeAttribute(deviceId, node) {
        return _command(deviceId, 'attributes', 'readNodeAttribute', [deviceId, node]);
    }

    function getDeviceTagsResult(deviceId) {
        return _command(deviceId, 'device-call', 'getDeviceTagsResult', [deviceId]);
    }

    function getSupportedProperty(endpoint, type) {
        if (options.fallback) {
            return options.fallback.getSupportedProperty(endpoint, type);
        }
        return Promise.reject(busError('refused', 'not available on this server'));
    }

    function getRequestResult(property) {
        if (options.fallback) {
            return options.fallback.getRequestResult(property);
        }
        return Promise.reject(busError('refused', 'not available on this server'));
    }

    function enableDevice(deviceName, enable) {
        const device = _deviceByName(deviceName);
        if (!device) {
            return Promise.resolve();
        }
        if (!tagPermission.canWriteDeviceInContext(device.id)) {
            log('debug', `devices.enableDevice: not authorized for '${deviceName}'`);
            return Promise.resolve();
        }
        return _command(device.id, 'device-call', 'enableDevice', [deviceName, enable]).catch(err => {
            log('error', `devices.enableDevice '${deviceName}': ${err && err.code || err && err.message || err}`);
        });
    }

    function setTagDaqSettings(tagId, settings) {
        if (!tagPermission.canWriteInContext(tagId)) {
            return null;
        }
        const deviceId = getDeviceIdFromTag(tagId);
        if (deviceId === null) {
            return null;
        }
        return _command(deviceId, 'device-call', 'setTagDaqSettings', [tagId, settings]);
    }

    function setDeviceProperty(deviceName, property) {
        const device = _deviceByName(deviceName);
        if (!device) {
            return null;
        }
        if (!tagPermission.canWriteDeviceInContext(device.id)) {
            log('debug', `devices.setDeviceProperty: not authorized for '${deviceName}'`);
            return null;
        }
        return _command(device.id, 'device-call', 'setDeviceProperty', [deviceName, property]);
    }

    const facade = {
        init, start, stop, load, loadDevice, update, updateDevice, removeDevice,
        getDevicesStatus, getDevicesValues, getDeviceValue, getTagValue, setTagValue, setDeviceValue,
        getDeviceIdFromTag, browseDevice, browseForDevices, readNodeAttribute, getDeviceTagsResult,
        isWoking, getSupportedProperty, getRequestResult, getTagFormat, enableDevice, getDevice, getTagId,
        getTagDaqSettings, setTagDaqSettings, getDeviceProperty, setDeviceProperty, getHistoricalTags,
        tagPermission
    };
    // not part of the devices interface (not enumerable): fed by the live bridge
    Object.defineProperty(facade, 'setStatus', {
        value: (deviceId, status) => statuses.set(deviceId, status), enumerable: false
    });
    Object.defineProperty(facade, 'isBusFacade', { value: true, enumerable: false });
    return facade;
}

function _plain(tag) {
    const result = { id: tag.id, value: tag.value, timestamp: tag.timestamp };
    if (tag.quality !== undefined) {
        result.quality = tag.quality;
    }
    return result;
}

module.exports = { create };
