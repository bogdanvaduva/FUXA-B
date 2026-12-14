/**
 * Plugin list of the project store (spec 018): row <-> entry mapping shared by the backends.
 * Store-wide tables `plugins` and `storemeta` (no project_id, outside TableType).
 */

'use strict';

const RECORDED_MARKER = 'plugins.recorded';

/** PluginEntry → [name, version, value, updated] */
function toRow(entry) {
    const value = {
        group: entry.group || '',
        type: entry.type || '',
        module: entry.module || '',
        custom: !!entry.custom
    };
    return [String(entry.name), String(entry.version || ''), JSON.stringify(value), new Date().toISOString()];
}

/** row { name, version, value, updated } → PluginEntry */
function fromRow(row) {
    let value = {};
    try {
        value = JSON.parse(row.value || '{}') || {};
    } catch (_) {
        value = {};
    }
    return {
        name: row.name,
        version: row.version || '',
        group: value.group || '',
        type: value.type || '',
        module: value.module || '',
        custom: !!value.custom,
        updated: row.updated || ''
    };
}

function isValidEntry(entry) {
    return !!entry && typeof entry.name === 'string' && entry.name.length > 0;
}

module.exports = {
    RECORDED_MARKER: RECORDED_MARKER,
    toRow: toRow,
    fromRow: fromRow,
    isValidEntry: isValidEntry
};
