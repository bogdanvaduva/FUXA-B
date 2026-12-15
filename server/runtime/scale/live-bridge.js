/**
 * Live bridge of the scaled mode (docs/specs/021-horizontal-scaling, design §4.6, ADR-003): the events of a
 * project that runs on a worker (device status, alarms snapshot, script console, script commands such as
 * $setView) go over the bus to the front servers, which send them to the views of that project.
 */

'use strict';

const EVENTS = {
    'device-status:changed': 'device-status',
    'script-console': 'script-console'
};

/**
 * Worker side
 * @param {*} options { bus, logger, alarmsOf: (projectId) => alarms manager (getSnapshot) }
 */
function createWorker(options) {
    const bus = options.bus;
    const logger = options.logger;

    function _publish(projectId, type, data) {
        return bus.publishEvent(projectId, type, data).catch((err) => {
            logger && logger.debug && logger.debug(`scale: event ${type} of project ${projectId} not published: ${err && err.code || err}`);
        });
    }

    function publishAlarms(projectId) {
        const mgr = options.alarmsOf ? options.alarmsOf(projectId) : null;
        if (!mgr || typeof mgr.getSnapshot !== 'function') {
            return Promise.resolve();
        }
        return _publish(projectId, 'alarms-snapshot', mgr.getSnapshot());
    }

    /**
     * Forward the events of a project (its runtime events) to the bus
     * @returns detach()
     */
    function attach(projectId, events) {
        const listeners = [];
        for (const [name, type] of Object.entries(EVENTS)) {
            const fn = (data) => _publish(projectId, type, data);
            events.on(name, fn);
            listeners.push([name, fn]);
        }
        const onAlarms = () => publishAlarms(projectId);
        events.on('alarms-status:changed', onAlarms);
        listeners.push(['alarms-status:changed', onAlarms]);
        return () => listeners.forEach(([name, fn]) => events.removeListener(name, fn));
    }

    return {
        attach,
        publishAlarms,
        publishScriptCommand: (projectId, command) => _publish(projectId, 'script-command', command)
    };
}

/**
 * Front side
 * @param {*} options { bus, logger, onDeviceStatus(projectId, event), onAlarms(projectId, snapshot),
 *                      onScriptConsole(projectId, data), onScriptCommand(projectId, data) }
 */
function createFront(options) {
    const bus = options.bus;
    const logger = options.logger;
    const followed = new Map();         // projectId -> reader

    const handlers = {
        'device-status': (pid, data) => options.onDeviceStatus && options.onDeviceStatus(pid, data),
        'alarms-snapshot': (pid, data) => options.onAlarms && options.onAlarms(pid, data),
        'script-console': (pid, data) => options.onScriptConsole && options.onScriptConsole(pid, data),
        'script-command': (pid, data) => options.onScriptCommand && options.onScriptCommand(pid, data)
    };

    bus.on('up', _onUp);

    async function _loadAlarms(projectId) {
        try {
            const snapshot = await bus.getAlarms(projectId);
            if (snapshot) {
                handlers['alarms-snapshot'](projectId, snapshot);
            }
        } catch (err) {
            logger && logger.warn(`scale: alarms of project ${projectId} not loaded: ${err && err.code || err}`);
        }
    }

    async function follow(projectId) {
        projectId = Number(projectId);
        if (followed.has(projectId)) {
            return;
        }
        const reader = bus.readEvents(projectId, '$', (event) => {
            const handler = handlers[event.type];
            if (handler) {
                handler(projectId, event.data);
            }
        });
        followed.set(projectId, reader);
        await reader.ready;
        await _loadAlarms(projectId);
    }

    function unfollow(projectId) {
        projectId = Number(projectId);
        const reader = followed.get(projectId);
        if (reader) {
            reader.stop();
            followed.delete(projectId);
        }
    }

    async function reconcile(projectIds) {
        const wanted = new Set((projectIds || []).map(Number));
        for (const id of Array.from(followed.keys())) {
            if (!wanted.has(id)) {
                unfollow(id);
            }
        }
        await Promise.all(Array.from(wanted).map(id => follow(id)));
    }

    function _onUp() {
        // the alarms may have changed during the outage
        followed.forEach((reader, projectId) => _loadAlarms(projectId));
    }

    function close() {
        bus.off('up', _onUp);
        for (const id of Array.from(followed.keys())) {
            unfollow(id);
        }
    }

    return { follow, unfollow, reconcile, close, projects: () => Array.from(followed.keys()) };
}

module.exports = { createWorker, createFront };
