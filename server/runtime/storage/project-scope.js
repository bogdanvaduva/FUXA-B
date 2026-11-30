/**
 * Per-project DAQ history scope (single-store multi-project model).
 * Different projects use different DAQ file/table names so their history is isolated.
 * The default project keeps the historic names (no prefix) for backward compatibility.
 */

'use strict';

function projectName(settings) {
    const name = settings && settings.storage && settings.storage.project;
    if (!name || name === 'default') {
        return '';
    }
    if (!/^[A-Za-z0-9_]{1,40}$/.test(name)) {
        return '';
    }
    return name;
}

/** Prefix for DAQ SQLite file names: '' for the default project, 'p_<name>_' otherwise. */
function daqFilePrefix(settings) {
    const name = projectName(settings);
    return name ? 'p_' + name + '_' : '';
}

module.exports = {
    projectName: projectName,
    daqFilePrefix: daqFilePrefix,
};
