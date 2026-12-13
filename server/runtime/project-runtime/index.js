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
 *                      devicesFactory, daqFactory, sendValues, sendStatus }
 */
function ProjectRuntime(options) {
    const project = { id: options.project.id, name: options.project.name };
    const base = options.runtime;
    const logger = _prefixedLogger(base.logger, project.name);
    var data = { devices: {}, server: null };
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
            getDeviceProperty: (query) => _getDeviceProperty(query)
        }
    };

    events.on('device-value:changed', (event) => _forward(options.sendValues, event));
    events.on('device-status:changed', (event) => _forward(options.sendStatus, event));

    this.id = project.id;
    this.name = project.name;
    this.context = context;
    this.devices = devices;
    this.daqStorage = daqStorage;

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
                await _read();
                _initOnce();            // a start that failed before the init recovers here
                await devices.start();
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
        data = { devices: (prj && prj.devices) || {}, server: (prj && prj.server) || null };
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
