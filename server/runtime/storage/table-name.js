/**
 * DAQ table name resolution.
 *
 * Per-device DAQ table: a device can define its own table (where its tag values are saved)
 * with `device.daqSettings.tableName`. An empty/undefined value falls back to the app-level
 * table `settings.daqstore.tableName`, which itself falls back to the backend's default
 * DAQ table (`data` for SQLite/PostgreSQL, `meters` for QuestDB/TDengine).
 *
 * Table names must be valid SQL identifiers; invalid names are ignored (treated as not set).
 */

'use strict';

const TABLE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_TABLE_IDENTIFIER_LENGTH = 63;

/**
 * Return `name` trimmed if it is a valid table identifier, '' otherwise.
 */
function sanitizeTableName(name, logger, source) {
    if (name === undefined || name === null) {
        return '';
    }
    const trimmed = String(name).trim();
    if (trimmed.length === 0) {
        return '';
    }
    if (!TABLE_IDENTIFIER.test(trimmed) || trimmed.length > MAX_TABLE_IDENTIFIER_LENGTH) {
        if (logger && typeof logger.warn === 'function') {
            logger.warn(`daq table name "${trimmed}"${source ? ` (${source})` : ''} is not a valid table name, ignored`);
        }
        return '';
    }
    return trimmed;
}

/**
 * App-level configured DAQ table base name (`settings.daqstore.tableName`), '' if not set/invalid.
 */
function getAppTableName(settings, logger) {
    return sanitizeTableName(settings?.daqstore?.tableName, logger, 'daqstore.tableName');
}

/**
 * Find a device by id (devices are keyed by id; also accepts `device.id` match).
 */
function findDevice(runtime, deviceId) {
    if (!deviceId) {
        return null;
    }
    const devices = runtime?.project?.getDevices?.();
    if (!devices) {
        return null;
    }
    if (devices[deviceId]) {
        return devices[deviceId];
    }
    return Object.values(devices).find(d => d && d.id === deviceId) || null;
}

/**
 * Find the device that owns `tagid`.
 */
function findTagDevice(runtime, tagid) {
    const devices = runtime?.project?.getDevices?.();
    if (!devices || tagid === undefined || tagid === null) {
        return null;
    }
    for (const key of Object.keys(devices)) {
        const device = devices[key];
        const tags = device?.tags || {};
        if (tags[tagid]) {
            return device;
        }
        if (Object.values(tags).some(t => t && t.id === tagid)) {
            return device;
        }
    }
    return null;
}

/**
 * Per-device DAQ table base name (`device.daqSettings.tableName`), '' if not set/invalid.
 */
function getDeviceTableName(runtime, deviceId, logger) {
    const device = findDevice(runtime, deviceId);
    if (!device) {
        return '';
    }
    return sanitizeTableName(device?.daqSettings?.tableName, logger, `device '${device.name || device.id}'`);
}

/**
 * Per-device DAQ table base name for the device that owns `tagid`, '' if not set/invalid.
 */
function getTagDeviceTableName(runtime, tagid, logger) {
    const device = findTagDevice(runtime, tagid);
    if (!device) {
        return '';
    }
    return sanitizeTableName(device?.daqSettings?.tableName, logger, `device '${device.name || device.id}'`);
}

module.exports = {
    TABLE_IDENTIFIER,
    MAX_TABLE_IDENTIFIER_LENGTH,
    sanitizeTableName,
    getAppTableName,
    findDevice,
    findTagDevice,
    getDeviceTableName,
    getTagDeviceTableName,
};
