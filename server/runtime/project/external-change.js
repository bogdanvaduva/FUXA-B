/**
 *  Apply a project change written by another FUXA instance on the same storage (PostgreSQL NOTIFY)
 *  without restarting the runtime: reload the project, then update only what the changed tables use,
 *  like a local edit (runtime.update) does:
 *  - devices: the added / changed devices are (re)started, the removed ones stopped, then the alarms reset
 *    (devicesSecurity: the credentials of the devices are not in the project data, all the devices restart)
 *  - alarms: alarms and notifications reset; notifications: notifications reset
 *  - scripts: scripts reset; reports: jobs reset
 *  The other tables (views, texts, general...) need the project reload only.
 */

'use strict';

const { TableType } = require('./storage/tables');

function _snapshot(devices) {
    const result = {};
    Object.keys(devices || {}).forEach(id => {
        result[id] = JSON.stringify(devices[id]);
    });
    return result;
}

/**
 * Reload the project and update the runtime managers for the changed tables
 * @param {string[]} tables changed tables
 * @param {*} ctx { project, devices, alarmsMgr, notificatorMgr, scriptsMgr, jobsMgr }
 * Resolve { devices: { updated: [], removed: [] }, reset: [] } (what was applied)
 */
async function applyExternalChange(tables, ctx) {
    const changed = new Set(tables || []);
    const before = _snapshot(ctx.project.getDevices());
    await ctx.project.load();
    const result = { devices: { updated: [], removed: [] }, reset: [] };
    const reset = (name, mgr) => {
        if (mgr && !result.reset.includes(name)) {
            mgr.reset();
            result.reset.push(name);
        }
    };

    if (changed.has(TableType.DEVICES) || changed.has(TableType.DEVICESSECURITY)) {
        const all = changed.has(TableType.DEVICESSECURITY);
        const after = ctx.project.getDevices() || {};
        Object.keys(after).forEach(id => {
            if (all || before[id] !== JSON.stringify(after[id])) {
                ctx.devices.updateDevice(after[id]);
                result.devices.updated.push(id);
            }
        });
        Object.keys(before).forEach(id => {
            if (!after[id]) {
                const device = JSON.parse(before[id]);
                ctx.devices.removeDevice(device);
                result.devices.removed.push(id);
            }
        });
        if (result.devices.updated.length || result.devices.removed.length) {
            reset('alarms', ctx.alarmsMgr);
        }
    }
    if (changed.has(TableType.ALARMS)) {
        reset('alarms', ctx.alarmsMgr);
        reset('notifications', ctx.notificatorMgr);
    }
    if (changed.has(TableType.NOTIFICATIONS)) {
        reset('notifications', ctx.notificatorMgr);
    }
    if (changed.has(TableType.SCRIPTS)) {
        reset('scripts', ctx.scriptsMgr);
    }
    if (changed.has(TableType.REPORTS)) {
        reset('reports', ctx.jobsMgr);
    }
    return result;
}

module.exports = {
    applyExternalChange: applyExternalChange,
};
