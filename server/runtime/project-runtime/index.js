/**
 * Project runtime: one project of the store that runs in addition to the open one.
 * It reads the project definition from the store and owns its devices manager and DAQ storage,
 * with a context that has the shape of the runtime the drivers use. Its values and status go to
 * the project room through sendValues / sendStatus. See docs/specs/002-project-runtimes.
 */

'use strict';

const Events = require('../events');

const State = {
    starting: 'starting',
    running: 'running',
    stopped: 'stopped',
    error: 'error',
    unknown: 'unknown'
};

const LOG_LEVELS = ['info', 'warn', 'error', 'debug'];

/**
 * @param {*} options { project: { id, name }, runtime, readProject, getDeviceSecurity,
 *                      devicesFactory, daqFactory, sendValues, sendStatus,
 *                      managers: { alarms, notificator, scripts } (factories, optional: spec 021 stage 4),
 *                      alarmStoreOf(projectId), sendAlarmsStatus(projectId), sendScriptConsole(projectId, output),
 *                      sendScriptCommand(projectId, command),
 *                      scheduler: { create, storageOf(projectId) } (optional: the project's scheduler, spec 021),
 *                      io, live: { emitToProject, whenAttached } (initial scheduler states to the project's views) }
 */
function ProjectRuntime(options) {
    const project = { id: options.project.id, name: options.project.name };
    const base = options.runtime;
    const logger = _prefixedLogger(base.logger, project.name);
    var data = { devices: {}, server: null, alarms: [], notifications: [], scripts: [] };
    var managers = null;                    // { alarms, notificator, scripts, scheduler } while running (spec 021 stage 4)
    const tagsSubscription = new Set();     // tags whose changes go out as tag-value:changed (scheduler master control)
    var state = State.stopped;
    var error = null;
    var queue = Promise.resolve();          // start / reload / stop run one after the other
    var initialized = false;                // devices and DAQ initialized (after the first read)

    const settings = Object.create(base.settings || {});
    settings.storage = Object.assign({}, (base.settings && base.settings.storage) || {}, { project: project.name });

    const events = Events.create();
    const devices = options.devicesFactory();
    const daqStorage = options.daqFactory();

    const context = {
        projectId: project.id,
        projectName: project.name,
        logger: logger,
        settings: settings,
        events: events,
        plugins: base.plugins,
        get gatewayHub() { return base.gatewayHub; },
        daqStorage: daqStorage,
        devices: devices,
        project: {
            getDevices: () => data.devices,
            getServer: () => data.devices['0'] || data.server || null,
            getDevice: (name) => Object.values(data.devices).find(device => device.name === name),
            getDeviceProperty: (query) => _getDeviceProperty(query),
            // read by the alarms, notifications and scripts managers (spec 021 stage 4)
            getAlarms: () => Promise.resolve(data.alarms),
            getNotifications: () => Promise.resolve(data.notifications),
            getScripts: () => Promise.resolve(data.scripts),
            // the scheduler reads the views (scheduler controls) of the project
            getProject: () => Promise.resolve(data.project)
        },
        checkPermission: function () {
            return base.checkPermission.apply(base, arguments);
        },
        get localization() { return base.localization; },
        alarmStore: options.alarmStoreOf ? options.alarmStoreOf(project.id) : undefined,
        alarmsMgr: null,
        notificatorMgr: null,
        scriptsMgr: null,
        scriptSendCommand: (command) => _forward(options.sendScriptCommand, command),
        // scheduler of the project (spec 021 stage 4)
        schedulerStorage: (options.scheduler && options.scheduler.storageOf) ? options.scheduler.storageOf(project.id) : undefined,
        emitDeviceValues: (event) => _forward(options.sendValues, event),
        io: options.io,
        live: options.live ? {
            emitToRunning: (event, value) => options.live.emitToProject(project.id, event, value),
            whenAttached: async (socket) => (await options.live.whenAttached(socket)) && Number(socket.projectId) === Number(project.id)
        } : undefined
    };

    events.on('device-value:changed', (event) => {
        _forward(options.sendValues, event);
        if (tagsSubscription.size && event && event.values) {
            tagsSubscription.forEach(tagId => {
                if (event.values[tagId]) {
                    events.emit('tag-value:changed', event.values[tagId]);
                }
            });
        }
    });
    events.on('tag-change:subscription', (tagId) => tagsSubscription.add(tagId));
    events.on('device-status:changed', (event) => _forward(options.sendStatus, event));
    events.on('alarms-status:changed', () => _forward(options.sendAlarmsStatus));
    events.on('script-console', (output) => _forward(options.sendScriptConsole, output));

    this.id = project.id;
    this.name = project.name;
    this.context = context;
    this.devices = devices;
    this.daqStorage = daqStorage;
    Object.defineProperty(this, 'alarmsMgr', { get: () => context.alarmsMgr });
    Object.defineProperty(this, 'notificatorMgr', { get: () => context.notificatorMgr });
    Object.defineProperty(this, 'scriptsMgr', { get: () => context.scriptsMgr });
    Object.defineProperty(this, 'scheduler', { get: () => (managers && managers.scheduler) || null });

    /**
     * Read the project and start its devices. Never rejects: a failure is the state 'error'.
     */
    this.start = function () {
        return _enqueue(async () => {
            state = State.starting;
            error = null;
            try {
                await _read();
                _initOnce();
                await devices.start();
                await _startManagers();
                state = State.running;
                logger.info(`project runtime started (${_deviceCount()} devices)`);
            } catch (err) {
                _fail(err, 'start');
            }
        });
    };

    /**
     * Read the project again and restart its devices (device saved, change from another instance)
     */
    this.reload = function () {
        return _enqueue(async () => {
            if (state === State.stopped) {
                return;
            }
            try {
                if (initialized) {
                    await devices.stop();
                }
                const before = _managedDefinitions();
                const failed = state === State.error;
                await _read();
                _initOnce();            // a start that failed before the init recovers here
                await devices.start();
                if (managers && !failed) {
                    await _resetChangedManagers(before);
                } else {
                    // first start of the managers, or again after a failure
                    await _stopManagers();
                    await _startManagers();
                }
                state = State.running;
                error = null;
                logger.info(`project runtime reloaded (${_deviceCount()} devices)`);
            } catch (err) {
                _fail(err, 'reload');
            }
        });
    };

    this.stop = function () {
        return _enqueue(async () => {
            if (state === State.stopped) {
                return;
            }
            try {
                await _stopManagers();
                if (initialized) {
                    await devices.stop();
                    daqStorage.reset && _safeReset();
                }
            } catch (err) {
                logger.error(`project runtime stop failed: ${_message(err)}`);
            }
            state = State.stopped;
            logger.info('project runtime stopped');
        });
    };

    this.info = function () {
        return { id: project.id, name: project.name, state: state, devices: _deviceCount(), error: error };
    };

    this.isRunning = function () {
        return state === State.running;
    };

    function _enqueue(fn) {
        queue = queue.catch(() => {}).then(fn);
        return queue;
    }

    function _initOnce() {
        if (!initialized) {
            daqStorage.init(settings, logger, context);
            devices.init(context);
            initialized = true;
        }
    }

    async function _read() {
        const prj = await options.readProject(project.id);
        data = {
            devices: (prj && prj.devices) || {}, server: (prj && prj.server) || null,
            alarms: (prj && prj.alarms) || [], notifications: (prj && prj.notifications) || [], scripts: (prj && prj.scripts) || [],
            project: prj || null
        };
    }

    /**
     * Alarms, notifications and scripts of the project (spec 021 stage 4): created and started after the
     * devices, in the order of the open project. A manager that fails to start does not stop the
     * others; the first failure is thrown afterwards, so the runtime state becomes 'error' (design §3.1)
     */
    async function _startManagers() {
        if (!options.managers || managers) {
            return;
        }
        managers = {};
        const created = [['alarms', 'alarmsMgr'], ['notificator', 'notificatorMgr'], ['scripts', 'scriptsMgr']];
        created.forEach(([key, member]) => {
            if (typeof options.managers[key] === 'function') {
                managers[key] = options.managers[key](context);
                context[member] = managers[key];
            }
        });
        let failure = null;
        for (const [key] of created) {
            if (managers[key]) {
                try {
                    await managers[key].start();
                } catch (err) {
                    failure = failure || new Error(`${key}: ${_message(err)}`);
                }
            }
        }
        if (options.scheduler && typeof options.scheduler.create === 'function') {
            try {
                managers.scheduler = options.scheduler.create();
                await managers.scheduler.init(settings, logger, context);
                await managers.scheduler.loadSchedulers();
            } catch (err) {
                failure = failure || new Error(`scheduler: ${_message(err)}`);
            }
        }
        if (failure) {
            throw failure;
        }
    }

    async function _stopManagers() {
        if (!managers) {
            return;
        }
        const running = managers;
        managers = null;
        if (running.scheduler) {
            try {
                running.scheduler.dispose();
            } catch (err) {
                logger.error(`project runtime scheduler stop failed: ${_message(err)}`);
            }
        }
        tagsSubscription.clear();
        for (const key of ['scripts', 'notificator', 'alarms']) {
            if (running[key]) {
                try {
                    await running[key].stop();
                } catch (err) {
                    logger.error(`project runtime ${key} stop failed: ${_message(err)}`);
                }
            }
        }
        context.alarmsMgr = context.notificatorMgr = context.scriptsMgr = null;
    }

    function _managedDefinitions() {
        return { alarms: JSON.stringify(data.alarms), notificator: JSON.stringify(data.notifications), scripts: JSON.stringify(data.scripts) };
    }

    /**
     * a reload reloads only the managers whose definitions changed (an alarms reset also clears their state);
     * the scheduler reloads its jobs from the store (a view with a scheduler control may have changed)
     */
    async function _resetChangedManagers(before) {
        const after = _managedDefinitions();
        Object.keys(after).forEach(key => {
            if (before[key] !== after[key] && managers[key] && managers[key].reset) {
                managers[key].reset();
            }
        });
        if (managers.scheduler) {
            await managers.scheduler.loadSchedulers();
        }
    }

    function _deviceCount() {
        return Object.keys(data.devices || {}).filter(id => id !== '0').length;
    }

    function _getDeviceProperty(query) {
        if (!query || query.query !== 'security' || typeof options.getDeviceSecurity !== 'function') {
            return Promise.reject();
        }
        return options.getDeviceSecurity(query.name, project.id);
    }

    function _forward(fn, event) {
        try {
            fn && fn(project.id, event);
        } catch (err) {
            logger.error(`project runtime send failed: ${_message(err)}`);
        }
    }

    function _safeReset() {
        try {
            daqStorage.reset();
        } catch (err) {
            logger.error(`project runtime DAQ reset failed: ${_message(err)}`);
        }
    }

    function _fail(err, action) {
        state = State.error;
        error = _message(err);
        logger.error(`project runtime ${action} failed: ${error}`);
    }
}

function _message(err) {
    return (err && err.message) ? err.message : String(err);
}

function _prefixedLogger(logger, name) {
    const result = {};
    LOG_LEVELS.forEach(level => {
        result[level] = function (message, ...rest) {
            if (logger && typeof logger[level] === 'function') {
                logger[level](`[project '${name}'] ${message}`, ...rest);
            }
        };
    });
    return result;
}

module.exports = {
    create: function (options) {
        return new ProjectRuntime(options);
    },
    State: State
};
