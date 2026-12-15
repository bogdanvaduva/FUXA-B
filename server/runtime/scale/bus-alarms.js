/**
 * Bus alarms and scripts facades (docs/specs/021-horizontal-scaling, design §4.6): on a front server they
 * stand in for the alarms and scripts managers of a project. The alarms come from the last alarms snapshot
 * published by the worker that runs the project (filtered per user here, as the manager does); the
 * acknowledgement, clear, history and the scripts run as commands on that worker.
 */

'use strict';

const { snapshotView } = require('../alarms');
const { busError } = require('./bus');

// the system functions of the scripts manager (runtime/scripts _getSystemFunctions)
const SYSTEM_FUNCTIONS = ['$getTag', '$setTag', '$getTagId', '$setView', '$enableDevice', '$getDevice', '$getTagDaqSettings',
    '$setTagDaqSettings', '$getDeviceProperty', '$setDeviceProperty', '$getHistoricalTags', '$sendMessage', '$getAlarms',
    '$getAlarmsHistory', '$ackAlarm'];

/**
 * @param {*} options {
 *   bus, projectId: number | () => number,
 *   holderOf: (projectId) => node | null      // the worker that runs the project's alarms and scripts (stage 3)
 *   checkPermission: (permission, resource) => { show, enabled }
 *   timeoutMs
 * }
 */
function createAlarms(options) {
    var snapshot = [];
    const projectId = () => (typeof options.projectId === 'function' ? options.projectId() : options.projectId);

    async function _send(type, payload) {
        const pid = projectId();
        const holder = await _holder(options, pid);
        if (!holder) {
            throw busError('no-owner', `no server runs the alarms of the project ${pid}`);
        }
        return options.bus.sendCommand(holder, Object.assign({ type, projectId: pid }, payload), { timeoutMs: options.timeoutMs });
    }

    const check = (permission, resource) => options.checkPermission(permission, resource);

    return {
        isBusFacade: true,
        start: () => Promise.resolve(),
        stop: () => Promise.resolve(),
        reset: () => {},
        clear: () => {},
        checkRetention: () => Promise.resolve(),
        /** the last snapshot of the worker (live bridge) */
        setSnapshot: (items) => { snapshot = Array.isArray(items) ? items : []; },
        getSnapshot: () => snapshot,
        getAlarmsStatus: (permission) => Promise.resolve(snapshotView.status(snapshot, permission, check)),
        getAlarmsValues: (filter, permission) => snapshotView.values(snapshot, filter, permission, check),
        getAlarmsString: (type) => snapshotView.string(snapshot, type),
        getAlarmsHistory: (query, permission) => _send('alarm-history', { query, permission }),
        setAlarmAck: (alarmName, userId, permission) => _send('alarm-ack', { name: alarmName, userId, permission }),
        // the worker clears and resets its manager
        clearAlarms: (all) => _send('alarms-clear', { all: !!all })
    };
}

/**
 * @param {*} options { bus, projectId, holderOf, getScripts: () => [script], settings: () => settings,
 *                      tagPermission (the user's context is sent with the script), timeoutMs }
 */
function createScripts(options) {
    const projectId = () => (typeof options.projectId === 'function' ? options.projectId() : options.projectId);

    async function _send(type, payload) {
        const pid = projectId();
        const holder = await _holder(options, pid);
        if (!holder) {
            throw busError('no-owner', `no server runs the scripts of the project ${pid}`);
        }
        const ctx = options.tagPermission && options.tagPermission.getCurrentContext ? options.tagPermission.getCurrentContext() : null;
        return options.bus.sendCommand(holder, Object.assign({ type, projectId: pid, user: ctx ? ctx.permission : undefined }, payload),
            { timeoutMs: options.timeoutMs });
    }

    /**
     * Same rule as the scripts manager (runtime/scripts isAuthorised), on the project's definitions
     */
    function isAuthorised(_script, permission) {
        const id = _script && _script.id;
        const st = (options.getScripts() || []).find(s => s && s.id === id);
        const settings = options.settings ? options.settings() : {};
        let admin = permission === -1 || permission === 255;
        if (settings && settings.userRole) {
            admin = admin || permission?.groups === -1 || permission?.groups === 255;
            if (admin) {
                return true;
            }
            if (!st || !st.permissionRoles || !Array.isArray(st.permissionRoles.enabled)) {
                return true;
            }
            if (permission && Array.isArray(permission.info?.roles)) {
                return st.permissionRoles.enabled.length <= 0 || permission.info.roles.some(role => st.permissionRoles.enabled.includes(role));
            }
            return false;
        }
        return !!(admin || (st && (!st.permission || st.permission & permission)));
    }

    return {
        isBusFacade: true,
        start: () => Promise.resolve(),
        stop: () => Promise.resolve(),
        reset: () => {},
        updateScript: () => {},
        removeScript: () => {},
        isAuthorised,
        isAuthorisedByScriptName: (name, permission) => {
            const st = (options.getScripts() || []).find(s => s && s.name === name);
            return st ? isAuthorised(st, permission) : false;
        },
        runScript: (script, toLogEvent = true) => _send('run-script', { script, toLogEvent }),
        sysFunctionExist: (name) => SYSTEM_FUNCTIONS.includes(name),
        runSysFunction: (name, params) => _send('run-sys-function', { name, params })
    };
}

/**
 * The command handlers on the worker for the alarms and scripts of its projects
 * @param {*} commands runtime/scale/commands.js instance
 * @param {*} managersOf (projectId) => { alarmsMgr, scriptsMgr, tagPermission } | null
 */
function registerHandlers(commands, managersOf) {
    const managers = (cmd, name) => {
        const m = managersOf(cmd.projectId);
        if (!m || !m[name]) {
            throw busError('no-owner', `the project ${cmd.projectId} is not run here`);
        }
        return m;
    };
    const asUser = (m, user, fn) => (m.tagPermission && user !== undefined ? m.tagPermission.runAsUser(user, fn) : fn());
    commands.register('alarm-ack', async (cmd) => managers(cmd, 'alarmsMgr').alarmsMgr.setAlarmAck(cmd.name, cmd.userId, cmd.permission));
    commands.register('alarm-history', async (cmd) => managers(cmd, 'alarmsMgr').alarmsMgr.getAlarmsHistory(cmd.query || {}, cmd.permission));
    commands.register('alarms-clear', async (cmd) => {
        const m = managers(cmd, 'alarmsMgr');
        await m.alarmsMgr.clearAlarms(cmd.all);
        m.alarmsMgr.reset();
        return true;
    });
    commands.register('run-script', async (cmd) => {
        const m = managers(cmd, 'scriptsMgr');
        return asUser(m, cmd.user, () => m.scriptsMgr.runScript(cmd.script, cmd.toLogEvent));
    });
    commands.register('run-sys-function', async (cmd) => {
        const m = managers(cmd, 'scriptsMgr');
        if (!m.scriptsMgr.sysFunctionExist(cmd.name)) {
            throw busError('not_found', 'script not found!');
        }
        return asUser(m, cmd.user, () => m.scriptsMgr.runSysFunction(cmd.name, cmd.params));
    });
}

/**
 * The project worker; the owners are refreshed once when it is not known (refreshOwners)
 */
async function _holder(options, pid) {
    let holder = options.holderOf ? options.holderOf(pid) : null;
    if (!holder && options.refreshOwners) {
        await options.refreshOwners();
        holder = options.holderOf(pid);
    }
    return holder;
}

module.exports = { createAlarms, createScripts, registerHandlers, SYSTEM_FUNCTIONS };
