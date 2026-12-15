
/**
 * 'runtime': Manager the communication with frontend (socket.io)
 */

var Promise = require('bluebird');
var Events = require('./events');
var events = Events.create();
var devices = require('./devices');
var project = require('./project');
var users = require('./users');
var apiKeys = require('./apikeys');
var alarms = require('./alarms');
var notificator = require('./notificator');
var scripts = require('./scripts');
var plugins = require('./plugins');
var utils = require('./utils');
var localization = require('./localization');
const path = require('path');
const daqstorage = require('./storage/daqstorage');
const prjstorage = require('./project/prjstorage');
const externalChangeApply = require('./project/external-change');
const schedulerStorage = require('./scheduler/scheduler-storage');
const schedulerService = require('./scheduler/scheduler-service');
const recipeStorage = require('./recipes/recipe-storage');
const recipeService = require('./recipes/recipe-service');
var jobs = require('./jobs');
const gatewayHubModule = require('./gateway/hub');
const liveModule = require('./live');
const projectRuntimeModule = require('./project-runtime');
const projectRuntimeManager = require('./project-runtime/manager');
const presenceModule = require('./live/presence');
const haModule = require('./ha');
const scaleModule = require('./scale');
const pgLeaseModule = require('./ha/pg-lease');
const tagPermission = require('./devices/tag-permission');
const metrics = require('./metrics');
const valueDispatcherModule = require('./live/value-dispatcher');
var valueDispatcher = null;

var api;
var settings
var logger;
var io;
var alarmsMgr;
var notificatorMgr;
var scriptsMgr;
var jobsMgr;
var gatewayHub = null;           // gateways (settings.role 'gateway') connected to this server
var live = liveModule.create();  // project rooms: the only path of live data to the clients
var projectRuntimes = null;      // projects running in addition to the open one (settings.runtimeProjects)
// the views the editors are editing, shared with the other servers of a PostgreSQL store (ADR-004)
var presence = presenceModule.create({
    live: live,
    logger: { warn: (message) => logger && logger.warn(message) },
    publish: (message) => (prjstorage.notifyPresence ? prjstorage.notifyPresence(message) : false)
});
var ha = null;                   // high availability: is this server the active one (lease)
var scale = null;                // scaled mode (docs/specs/021-horizontal-scaling): role, node, start checks
var processing = false;          // the open project is processed here (devices, alarms, scripts, ...)
var processingReady = null;
var schedulerInitPromise = Promise.resolve();
var tagsSubscription = new Map();
var socketPool = new Map();
var socketMutex = new Map();
var runtimeStarted = false;
var pluginsStoreKey = null;     // project store the plugins were last synced with (prjstorage.storeKey(), spec 018)
var usersStoreKey = null;       // users store in use (users.storeKey(): SQLite file or PostgreSQL database and schema)

// project changes of other FUXA instances (shared PostgreSQL project storage)
const EXTERNAL_CHANGE_DELAY = 1000;
var externalChange = { timer: null, tables: new Set(), reconnected: false, unscoped: false, running: false };

function isSocketWriteAuthorized(socket) {
    if (!settings || !settings.secureEnabled || settings.secureOnlyEditor) {
        return true;
    }
    return !!(socket && socket.isAuthenticated);
}

/**
 * Wait for the attach of the socket to the running project (live channel, ADR-004):
 * true if attached, otherwise false and the refusal is logged
 */
async function requireProject(socket, event) {
    if (await live.whenAttached(socket)) {
        return true;
    }
    logger.warn(`${event}: refused, socket not attached to a project (${socket && socket.userId || 'guest'})`);
    return false;
}

/**
 * Scaled mode (spec 021): the node of the open project while it runs, else null
 */
function cluster() {
    return (scale && scale.enabled && scale.cluster) || null;
}

/**
 * The open project's devices, alarms and scripts: the local managers, or in scaled mode the bus facades
 * (runtime/scale/node.js: the devices run on the workers, alarms and scripts on the project worker)
 */
function devicesNow() {
    const node = cluster();
    return node ? node.devices : devices;
}

function alarmsNow() {
    const node = cluster();
    return node ? node.alarmsMgr : alarmsMgr;
}

function scriptsNow() {
    const node = cluster();
    return node ? node.scriptsMgr : scriptsMgr;
}

/**
 * The runtime that serves the requests of the socket: the open project or a project runtime
 * (docs/specs/002-project-runtimes). null if the socket's project has no runtime.
 * @returns { open, projectId, devices, daqStorage, sendValues(event) }
 */
function scopeOf(socket) {
    const projectId = socket ? socket.projectId : null;
    const open = live.runningProject();
    if (projectId === null || projectId === undefined || (open && Number(open.id) === Number(projectId))) {
        return { open: true, projectId: open ? open.id : null, devices: devicesNow(), daqStorage: daqstorage, tagPermission: tagPermission, sendValues: cluster() ? sendDeviceValues : updateDeviceValues };
    }
    const prt = projectRuntimes && projectRuntimes.get(projectId);
    if (!prt) {
        return null;
    }
    return {
        open: false, projectId: prt.id, devices: prt.devices, daqStorage: prt.daqStorage,
        tagPermission: (prt.devices && prt.devices.tagPermission) || tagPermission,
        sendValues: (event) => sendDeviceValuesTo(prt.id, event)
    };
}

/**
 * requireProject, then the scope of the socket (see scopeOf), or null when refused
 */
async function requireScope(socket, event) {
    if (!(await requireProject(socket, event))) {
        return null;
    }
    const scope = scopeOf(socket);
    if (!scope) {
        logger.warn(`${event}: refused, project ${socket.projectId} has no runtime (${socket.userId || 'guest'})`);
    }
    return scope;
}

/**
 * Editor and alarm requests: only for a socket of the open project
 */
async function requireOpenProject(socket, event) {
    const scope = await requireScope(socket, event);
    if (scope && !scope.open) {
        logger.warn(`${event}: refused, only for the open project (${socket.userId || 'guest'})`);
        return false;
    }
    return !!scope;
}

function isSocketAdminAuthorized(socket) {
    if (!settings || !settings.secureEnabled) {
        return true;
    }
    return !!(socket && socket.isAuthenticated && api?.authJwt?.haveAdminPermission(socket.userGroups));
}

function init(_io, _api, _settings, _log, eventsMain) {
    io = _io;
    settings = _settings;
    logger = _log;
    api = _api;
    localization.init({
        i18nPath: settings.httpStatic ? path.join(settings.httpStatic, 'assets', 'i18n') : undefined,
        logger
    });
    // check runtime init dependency and send to main if ready
    var checkInit = function () {
        if (!events.listenerCount('init-plugins-ok') && !events.listenerCount('init-users-ok') && !events.listenerCount('init-project-ok')) {
            eventsMain.emit('init-runtime-ok');
        }
    }
    events.once('init-plugins-ok', checkInit);
    events.once('init-users-ok', checkInit);
    events.once('init-project-ok', checkInit);


    daqstorage.init(settings, logger, runtime);

    // Initialize recipe services
    recipeStorage.init(settings, logger, runtime).then(() => {
        return recipeService.init(settings, logger, runtime);
    }).then(() => {
        logger.info('runtime init recipes successful!', true);
    }).catch(err => {
        logger.error('runtime.failed-to-init recipes: ' + err);
    });

    apiKeys.init(settings, logger).then(() => {
        logger.info('runtime init apiKeys successful!', true);
    }).catch(err => {
        logger.error('runtime.failed-to-init apiKeys: ' + err);
    });

    users.init(settings, logger).then(async result => {
        logger.info('runtime init users successful!', true);
        usersStoreKey = _usersStoreKey();
        _setTokensUsersStore(usersStoreKey);
        // the security settings of the users store, before the server listens (docs/specs/006-security-in-project-store)
        await _syncSecurity('start');
        events.emit('init-users-ok');
    }).catch(function (err) {
        logger.error('runtime.failed-to-init users');
    });

    const projectInitPromise = project.init(settings, logger, runtime);
    projectInitPromise.then(result => {
        logger.info('runtime init project successful!', true);
        events.emit('init-project-ok');
        _initPlugins(true);
    }).catch(function (err) {
        logger.error('runtime.failed-to-init project');
        _initPlugins(false);
    });

    // scheduler services: the schedulers live in the project store (spec 021, ADR-009)
    schedulerInitPromise = Promise.resolve(projectInitPromise).catch(() => {}).then(() => {
        return schedulerStorage.init(settings, logger, runtime);
    }).then(() => {
        return schedulerService.init(settings, logger, runtime);
    }).then(() => {
        logger.info('runtime init scheduler services successful!', true);
    }).catch(err => {
        logger.error('runtime.failed-to-init scheduler services: ' + err);
    });
    alarmsMgr = alarms.create(runtime);
    notificatorMgr = notificator.create(runtime);
    scriptsMgr = scripts.create(runtime);
    jobsMgr = jobs.create(runtime);
    devices.init(runtime);

    // scaled mode: checks the store and Redis before anything is processed (spec 021 design §4.1);
    // when it is on, high availability is not used
    scale = scaleModule.create({ settings: settings, logger: logger });
    scale.onReady(() => {
        if (runtimeStarted) {
            return startProcessing().catch(err => logger.error(`runtime: start in scaled mode failed: ${err && err.message || err}`));
        }
    });

    // gateways: the devices with device.gateway are read by that gateway, which pushes the values here.
    // In scaled mode they connect to the front servers only (a worker has no gateway hub, spec 021 §5.5)
    if (io && io.httpServer && !(scale.enabled && !scale.isFront())) {
        gatewayHub = gatewayHubModule.create();
        gatewayHub.init(runtime, {
            server: io.httpServer, basePath: settings.basePath || '',
            // high availability: only the active server takes the gateways
            accepts: () => (scale && scale.enabled) ? scale.isReady() : (!ha || ha.role() === haModule.Role.active)
        });
    }

    // project in PostgreSQL shared by several FUXA: reload when another instance changes it
    prjstorage.onExternalChange(onProjectStorageChange);
    // editors of the other servers of the store (docs/specs/003-editing-together ADR-004)
    prjstorage.onPresence && prjstorage.onPresence((message, origin) => presence.onRemote(message, origin));

    // live channel: every socket is attached to the running project room if its user may access it
    live.init({
        io: io,
        logger: logger,
        // the views are open when only the editor is secured (secureOnlyEditor): no sign in, no project permission
        isSecure: () => !!(settings && settings.secureEnabled && !settings.secureOnlyEditor),
        socketPermission: getSocketPermission,
        isAdmin: isSocketLiveAdmin,
        projectSource: runningProjectSource,
        projectPermission: (name) => prjstorage.getProjectPermission(name),
        requestedProject: (socket) => socket && socket.handshake && socket.handshake.query ? socket.handshake.query.project : null,
        resolveProject: async (name) => {
            const prt = projectRuntimes && projectRuntimes.findByName(name);
            return prt ? { id: prt.id, name: prt.name } : null;
        },
        projectName: (id) => {
            const prt = projectRuntimes && projectRuntimes.get(id);
            return prt ? prt.name : null;
        },
        // a socket moved to another project (switch, permission) no longer edits a view of the old one
        onLeave: (socket, projectId) => presence.leave(socket, projectId)
    });

    // values to the views: only to the subscribed sockets, grouped in a window (spec 021, ADR-006).
    // Without the liveValues setting (older settings not merged, tests) every change is sent at once.
    if (valueDispatcher) {
        valueDispatcher.close();
    }
    valueDispatcher = valueDispatcherModule.create({
        windowMs: () => (settings && settings.liveValues && typeof settings.liveValues.windowMs === 'number') ? settings.liveValues.windowMs : 0,
        deniedOf: (socket, projectId) => {
            const tp = tagPermissionForProject(projectId);
            return tp.isActive() ? getSocketReadFilter(socket, tp).denied : null;
        },
        logger: logger,
        metrics: metrics
    });

    // projects that run in addition to the open one: own devices and DAQ, values to their room
    projectRuntimes = projectRuntimeManager.create({
        logger: logger,
        settings: () => settings,
        getProjectId: (name) => prjstorage.getProjectId(name),
        openProject: runningProjectSource,
        factory: (prj) => projectRuntimeModule.create({
            project: prj,
            runtime: runtime,
            readProject: (pid) => project.readProject(pid),
            getDeviceSecurity: (name, pid) => prjstorage.getSection(prjstorage.TableType.DEVICESSECURITY, name, pid).then(rows => rows && rows[0]),
            devicesFactory: devices.create,
            daqFactory: daqstorage.create,
            sendValues: sendDeviceValuesTo,
            sendStatus: (pid, event) => live.emitToProject(pid, Events.IoEventTypes.DEVICE_STATUS, event),
            // alarms, notifications and scripts of the project (spec 021 stage 4)
            managers: { alarms: alarms.create, notificator: notificator.create, scripts: scripts.create },
            alarmStoreOf: (pid) => (typeof alarms.storeOf === 'function' ? alarms.storeOf(pid) : undefined),
            sendAlarmsStatus: (pid) => updateAlarmsStatusOf(pid),
            sendScriptConsole: (pid, output) => live.emitToProject(pid, Events.IoEventTypes.SCRIPT_CONSOLE, output),
            sendScriptCommand: (pid, command) => live.emitToProject(pid, Events.IoEventTypes.SCRIPT_COMMAND, command),
            scheduler: (typeof schedulerService.create === 'function' && typeof schedulerStorage.forProject === 'function')
                ? { create: schedulerService.create, storageOf: (pid) => schedulerStorage.forProject(pid) } : undefined,
            io: io,
            live: live
        })
    });

    // high availability: one active server per project on a PostgreSQL store (docs/specs/004-high-availability)
    var leaseStore = null;
    const lease = () => leaseStore || (leaseStore = pgLeaseModule.create({ settings: settings, logger: logger }));
    ha = haModule.create({
        settings: settings,
        logger: logger,
        leaseStore: {
            claim: (pid, node, seconds) => lease().claim(pid, node, seconds),
            release: (node) => lease().release(node)
        },
        projectId: async () => (await runningProjectSource()).id,
        onChange: onHaRoleChange
    });

    events.on('project-device:change', updateDevice);
    events.on('device-value:changed', updateDeviceValues);
    events.on('device-status:changed', updateDeviceStatus);
    events.on('alarms-status:changed', updateAlarmsStatus);
    events.on('tag-change:subscription', subscriptionTagChange);
    events.on('script-console', scriptConsoleOutput);

    io.on('connection', async (socket) => {
        if (scale.enabled && !scale.isFront()) {
            // scaled mode: a worker serves no views (spec 021 FR-10)
            socket.disconnect(true);
            return;
        }
        logger.info(`socket.io client connected ${socket.id}`);
        socket.tagsClientSubscriptions = [];
        // check authorizations
        const query = (socket && socket.handshake && socket.handshake.query) ? socket.handshake.query : {};
        var token = query.token;
        if (!query.token || query.token === 'null') {
            token = api.authJwt.getGuestToken();
        }
        socket.userId = null;
        socket.userGroups = null;
        socket.isAuthenticated = !settings.secureEnabled;
        if (settings.secureEnabled) {
            try {
                const decoded = api.authJwt.decode(token);
                socket.userId = decoded.id;
                socket.userGroups = decoded.groups;
                socket.isAuthenticated = decoded.id && decoded.id !== 'guest';
                if (!settings.secureOnlyEditor) {
                    logger.info(`Client connected with ${socket.isAuthenticated ? 'authenticated token' : 'guest access'}`);
                }
            } catch (error) {
                logger.error(`Token error: ${error}`);
                socket.disconnect();
                return;
            }
        }

        metrics.gauge('sockets').add(1);
        socket.on('disconnect', (reason) => {
            metrics.gauge('sockets').add(-1);
            valueDispatcher && valueDispatcher.unsubscribe(socket);
            logger.info('socket.io disconnection:', socket.id, 'reason', reason);
            presence.leave(socket, socket.projectId);
        });
        // the editor tells the view it is editing, the other editors of the project are told
        socket.on(Events.IoEventTypes.EDITOR_PRESENCE, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.EDITOR_PRESENCE))) {
                return;
            }
            if (!isSocketAdminAuthorized(socket)) {
                logger.warn(`${Events.IoEventTypes.EDITOR_PRESENCE}: unauthorized request from ${socket.userId || 'guest'}`);
                return;
            }
            presence.set(socket, message && message.viewId);
        });

        // client ask device status
        socket.on(Events.IoEventTypes.DEVICE_STATUS, async (message) => {
            const scope = await requireScope(socket, Events.IoEventTypes.DEVICE_STATUS);
            if (!scope) {
                return;
            }
            if (message === 'get') {
                var adevs = scope.devices.getDevicesStatus();
                for (var id in adevs) {
                    socket.emit(Events.IoEventTypes.DEVICE_STATUS, { id: id, status: adevs[id] });
                }
            } else {
                logger.warn(`${Events.IoEventTypes.DEVICE_STATUS}: rejected client status update from ${socket.userId || 'guest'}`);
            }
        });
        // client ask device property
        socket.on(Events.IoEventTypes.DEVICE_PROPERTY, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_PROPERTY))) {
                return;
            }
            try {
                if (!isSocketAdminAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_PROPERTY}: unauthorized request from ${socket.userId || 'guest'}`);
                    return;
                }
                if (message && message.endpoint && message.type) {
                    devicesNow().getSupportedProperty(message.endpoint, message.type).then(result => {
                        message.result = result;
                        socket.emit(Events.IoEventTypes.DEVICE_PROPERTY, message);
                    }).catch(function (err) {
                        logger.error(`${Events.IoEventTypes.DEVICE_PROPERTY}: ${err}`);
                        message.error = err;
                        socket.emit(Events.IoEventTypes.DEVICE_PROPERTY, message);
                    });
                } else {
                    logger.error(`${Events.IoEventTypes.DEVICE_PROPERTY}: wrong message`);
                    message = message || {};
                    message.error = 'wrong message';
                    socket.emit(Events.IoEventTypes.DEVICE_PROPERTY, message);
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_PROPERTY}: ${err}`);
            }
        });
        // client ask device values
        socket.on(Events.IoEventTypes.DEVICE_VALUES, async (message) => {
            const scope = await requireScope(socket, Events.IoEventTypes.DEVICE_VALUES);
            if (!scope) {
                if (message && message.cmd === 'set' && message.var) {
                    socket.emit(Events.IoEventTypes.DEVICE_VALUES, { cmd: 'set-unauthorized', var: message.var });
                }
                return;
            }
            try {
                if (message === 'get' || message?.cmd === 'get') {
                    var adevs = scope.devices.getDevicesValues();
                    for (var id in adevs) {
                        scope.sendValues({ id: id, values: adevs[id] || {}, force: true });
                    }
                } else if (message.cmd === 'set' && message.var) {
                    if (!isSocketWriteAuthorized(socket)) {
                        logger.warn(`${Events.IoEventTypes.DEVICE_VALUES}: unauthorized write attempt from ${socket.userId || 'guest'}`);
                        socket.emit(Events.IoEventTypes.DEVICE_VALUES, { cmd: 'set-unauthorized', var: message.var });
                        return;
                    }
                    const tp = scope.tagPermission || tagPermission;
                    if (tp.isActive() && !tp.canWrite(getSocketPermission(socket), message.var.id)) {
                        logger.warn(`${Events.IoEventTypes.DEVICE_VALUES}: tag write not authorized '${message.var.id}' from ${socket.userId || 'guest'}`);
                        socket.emit(Events.IoEventTypes.DEVICE_VALUES, { cmd: 'set-unauthorized', var: message.var, unauthorized: { write: [message.var.id] } });
                        return;
                    }
                    // permission already checked: no user context, to not propagate it to the driver timers/events
                    scope.devices.setDeviceValue(message.var.source, message.var.id, message.var.value, message.fnc);
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_VALUES}: ${err}`);
            }
        });
        // client ask device browse
        socket.on(Events.IoEventTypes.DEVICE_BROWSE, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_BROWSE))) {
                return;
            }
            try {
                if (!isSocketAdminAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_BROWSE}: unauthorized request from ${socket.userId || 'guest'}`);
                    return;
                }
                if (message) {
                    if (message.device) {
                        devicesNow().browseDevice(message.device, message.node, function (nodes) {
                            socket.emit(Events.IoEventTypes.DEVICE_BROWSE, nodes);
                        }).then(result => {
                            message.result = result;
                            socket.emit(Events.IoEventTypes.DEVICE_BROWSE, message);
                        }).catch(function (err) {
                            logger.error(`${Events.IoEventTypes.DEVICE_BROWSE}: ${err}`);
                            message.error = err;
                            socket.emit(Events.IoEventTypes.DEVICE_BROWSE, message);
                        });
                    }
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_BROWSE}: ${err}`);
            }
        });
        socket.on(Events.IoEventTypes.DEVICE_BROWSE_FOR_DEVICES, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_BROWSE_FOR_DEVICES))) {
                return;
            }
            if (!isSocketAdminAuthorized(socket)) {
                logger.warn(`${Events.IoEventTypes.DEVICE_BROWSE_FOR_DEVICES}: unauthorized request from ${socket.userId || 'guest'}`);
                return;
            }
            if (!message || !message.device) {
                return;
            }
            devicesNow().browseForDevices(message.device, message.node).then(result => {
                socket.emit(Events.IoEventTypes.DEVICE_BROWSE_FOR_DEVICES, { ...message, result });
            }).catch(error => {
                logger.error(`${Events.IoEventTypes.DEVICE_BROWSE_FOR_DEVICES}: ${error}`);
                socket.emit(Events.IoEventTypes.DEVICE_BROWSE_FOR_DEVICES, { ...message, error: error.message || error });
            });
        });
        // client ask device node attribute
        socket.on(Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE))) {
                return;
            }
            try {
                if (!isSocketAdminAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE}: unauthorized request from ${socket.userId || 'guest'}`);
                    return;
                }
                if (message) {
                    if (message.device) {
                        devicesNow().readNodeAttribute(message.device, message.node).then(result => {
                            socket.emit(Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE, message);
                        }).catch(function (err) {
                            logger.error(`${Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE}: ${err}`);
                            message.error = err;
                            socket.emit(Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE, message);
                        });
                    }
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_NODE_ATTRIBUTE}: ${err}`);
            }
        });
        // client query DAQ values
        socket.on(Events.IoEventTypes.DAQ_QUERY, async (msg) => {
            const scope = await requireScope(socket, Events.IoEventTypes.DAQ_QUERY);
            if (!scope) {
                socket.emit(Events.IoEventTypes.DAQ_ERROR, { gid: msg && msg.gid, error: 'unauthorized' });
                return;
            }
            try {
                if (msg && Array.isArray(msg.sids) && msg.sids.length) {
                    // Not authorized tags are returned empty (no error, to keep the UI stable)
                    // (only if tag permission is configured, otherwise null and as before)
                    const tp = scope.tagPermission || tagPermission;
                    const deniedSids = tp.isActive()
                        ? tp.getDeniedRead(getSocketPermission(socket), msg.sids)
                        : null;
                    const unauthorizedSids = deniedSids?.size ? deniedSids : null;
                    const TIME_CHUNK_SIZE = 6 * 60 * 60 * 1000;
                    const MAX_TIME_CHUNKS = 744; // Maximum query range: 186 days
                    const MAX_SIDS = 100;
                    if (msg.sids.length > MAX_SIDS) {
                        socket.emit(Events.IoEventTypes.DAQ_ERROR, {
                            gid: msg.gid,
                            error: `Invalid DAQ query (maximum ${MAX_SIDS} tags)`
                        });
                        return;
                    }
                    if (!Number.isFinite(msg.from) || !Number.isFinite(msg.to) || msg.from >= msg.to ||
                        msg.to - msg.from > TIME_CHUNK_SIZE * MAX_TIME_CHUNKS) {
                        socket.emit(Events.IoEventTypes.DAQ_ERROR, {
                            gid: msg.gid,
                            error: 'Invalid DAQ time range (maximum range is 186 days)'
                        });
                        return;
                    }
                    const timeChunks = utils.chunkTimeRange(msg.from, msg.to, msg.chunked ? TIME_CHUNK_SIZE : 0);
                    const processChunks = async () => {
                        var counter = 1;
                        for (const chunk of timeChunks) {
                            try {
                                var dbfncs = [];
                                for (let i = 0; i < msg.sids.length; i++) {
                                    dbfncs.push(unauthorizedSids?.has(msg.sids[i]) ? Promise.resolve([]) : scope.daqStorage.getNodeValues(msg.sids[i], chunk.start, chunk.end));
                                }
                                const values = await Promise.all(dbfncs);
                                const daqResult = {
                                    gid: msg.gid,
                                    result: values,
                                    chunk: {
                                        index: counter++,
                                        of: timeChunks.length
                                    }
                                };
                                if (unauthorizedSids) {
                                    daqResult.unauthorized = { read: Array.from(unauthorizedSids) };
                                }
                                socket.emit(Events.IoEventTypes.DAQ_RESULT, daqResult);
                            } catch (error) {
                                logger.error(`${Events.IoEventTypes.DAQ_QUERY}: ${error.stack || error}`);
                                socket.emit(Events.IoEventTypes.DAQ_ERROR, { gid: msg.gid, error });
                                return;
                            }
                        }
                    }
                    processChunks();
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DAQ_QUERY}: ${err}`);
                socket.emit(Events.IoEventTypes.DAQ_ERROR, {
                    gid: msg && msg.gid,
                    error: err && err.message ? err.message : String(err)
                });
            }
        });
        // client ask alarms status
        socket.on(Events.IoEventTypes.ALARMS_STATUS, async (message) => {
            // the alarms of the socket's project: the open project or a project runtime (spec 021 TASK-013)
            const scope = await requireScope(socket, Events.IoEventTypes.ALARMS_STATUS);
            if (!scope) {
                return;
            }
            if (message === 'get') {
                updateAlarmsStatus(socket, scope);
            }
        });
        // client ask host interfaces
        socket.on(Events.IoEventTypes.HOST_INTERFACES, (message) => {
            try {
                if (!isSocketAdminAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.HOST_INTERFACES}: unauthorized request from ${socket.userId || 'guest'}`);
                    return;
                }
                if (message === 'get') {
                    message = {};
                    utils.getHostInterfaces().then(result => {
                        message.result = result;
                        socket.emit(Events.IoEventTypes.HOST_INTERFACES, message);
                    }).catch(function (err) {
                        logger.error(`${Events.IoEventTypes.HOST_INTERFACES}: ${err}`);
                        message.error = err;
                        socket.emit(Events.IoEventTypes.HOST_INTERFACES, message);
                    });
                } else {
                    logger.error(`${Events.IoEventTypes.HOST_INTERFACES}: wrong message`);
                    message.error = 'wrong message';
                    socket.emit(Events.IoEventTypes.HOST_INTERFACES, message);
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.HOST_INTERFACES}: ${err}`);
            }
        });
        // client ask device webapi request and return result
        socket.on(Events.IoEventTypes.DEVICE_WEBAPI_REQUEST, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_WEBAPI_REQUEST))) {
                return;
            }
            try {
                if (!isSocketAdminAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_WEBAPI_REQUEST}: unauthorized request from ${socket.userId || 'guest'}`);
                    return;
                }
                if (message && message.property) {
                    devicesNow().getRequestResult(message.property).then(result => {
                        message.result = result;
                        socket.emit(Events.IoEventTypes.DEVICE_WEBAPI_REQUEST, message);
                    }).catch(function (err) {
                        logger.error(`${Events.IoEventTypes.DEVICE_WEBAPI_REQUEST}: ${err}`);
                        message.error = err;
                        socket.emit(Events.IoEventTypes.DEVICE_WEBAPI_REQUEST, message);
                    });
                } else {
                    logger.error(`${Events.IoEventTypes.DEVICE_WEBAPI_REQUEST}: wrong message`);
                    message = message || {};
                    message.error = 'wrong message';
                    socket.emit(Events.IoEventTypes.DEVICE_WEBAPI_REQUEST, message);
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_WEBAPI_REQUEST}: ${err}`);
            }
        });
        // client ask device tags configurtions, used for connections that load tags dinamically (webapi)
        socket.on(Events.IoEventTypes.DEVICE_TAGS_REQUEST, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_TAGS_REQUEST))) {
                return;
            }
            try {
                if (!isSocketAdminAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_TAGS_REQUEST}: unauthorized request from ${socket.userId || 'guest'}`);
                    return;
                }
                if (message && message.deviceId) {
                    devicesNow().getDeviceTagsResult(message.deviceId).then(result => {
                        message.result = result;
                        socket.emit(Events.IoEventTypes.DEVICE_TAGS_REQUEST, message);
                    }).catch(function (err) {
                        logger.error(`${Events.IoEventTypes.DEVICE_TAGS_REQUEST}: ${err}`);
                        message.error = err;
                        socket.emit(Events.IoEventTypes.DEVICE_TAGS_REQUEST, message);
                    });
                } else {
                    logger.error(`${Events.IoEventTypes.DEVICE_TAGS_REQUEST}: wrong message`);
                    message.error = 'wrong message';
                    socket.emit(Events.IoEventTypes.DEVICE_TAGS_REQUEST, message);
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_TAGS_REQUEST}: ${err}`);
            }
        });
        socket.on(Events.IoEventTypes.DEVICE_TAGS_SUBSCRIBE, async (message) => {
            try {
                // Never trust the client payload: a non-array value would make
                // the broadcast loop below throw on .includes() and abort the
                // delivery for every other socket (see updateDeviceValues).
                const tagsId = message && message.tagsId;
                socket.tagsClientSubscriptions = Array.isArray(tagsId)
                    ? tagsId.filter(id => typeof id === 'string')
                    : [];
                valueDispatcher && valueDispatcher.subscribe(socket, socket.tagsClientSubscriptions);
                // tag read permission: checked here, once for the subscription, the broadcast uses the result
                socket.tagsReadFilter = null;
                const tp = tagPermissionOf(socket);
                if (tp.isActive()) {
                    const readFilter = getSocketReadFilter(socket, tp);
                    // inform the client about the subscribed tags not authorized (their values are not sent)
                    const deniedRead = readFilter.denied.size
                        ? socket.tagsClientSubscriptions.filter(id => readFilter.denied.has(id))
                        : [];
                    if (deniedRead.length) {
                        socket.emit(Events.IoEventTypes.DEVICE_VALUES, { cmd: 'unauthorized', unauthorized: { read: deniedRead } });
                    }
                }
                if (message && message.sendLastValue) {
                    // the subscription is kept, the values only for a socket of the running project
                    const scope = await requireScope(socket, Events.IoEventTypes.DEVICE_TAGS_SUBSCRIBE);
                    if (!scope) {
                        return;
                    }
                    var adevs = scope.devices.getDevicesValues();
                    for (var id in adevs) {
                        scope.sendValues({ id: id, values: adevs[id] || {}, force: true });
                    }
                }
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_TAGS_SUBSCRIBE}: ${err}`);
            }
        });
        socket.on(Events.IoEventTypes.DEVICE_TAGS_UNSUBSCRIBE, (message) => {
            try {
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_TAGS_UNSUBSCRIBE}: ${err}`);
            }
        });
        socket.on(Events.IoEventTypes.DEVICE_ENABLE, async (message) => {
            if (!(await requireOpenProject(socket, Events.IoEventTypes.DEVICE_ENABLE))) {
                return;
            }
            try {
                if (!isSocketWriteAuthorized(socket)) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_ENABLE}: unauthorized enable attempt from ${socket.userId || 'guest'}`);
                    return;
                }
                // device permission: checked here with the socket user (no user context, to not propagate it to the driver)
                const device = tagPermission.isActive() ? project.getDevice(message.deviceName) : null;
                if (device && !tagPermission.checkDevice(getSocketPermission(socket), device.id).write) {
                    logger.warn(`${Events.IoEventTypes.DEVICE_ENABLE}: device '${message.deviceName}' not authorized for ${socket.userId || 'guest'}`);
                    return;
                }
                devicesNow().enableDevice(message.deviceName, message.enable);
            } catch (err) {
                logger.error(`${Events.IoEventTypes.DEVICE_ENABLE}: ${err}`);
            }
        });
        // client cancel recipe execution
        socket.on('recipe:cancel-execution', async (message) => {
            if (!(await requireOpenProject(socket, 'recipe:cancel-execution'))) {
                return;
            }
            try {
                if (!isSocketWriteAuthorized(socket)) {
                    logger.warn('recipe:cancel-execution: unauthorized request from ' + (socket.userId || 'guest'));
                    return;
                }
                if (message && message.recipeId) {
                    runtime.recipeService.cancelRecipe(message.recipeId);
                }
            } catch (err) {
                logger.error('recipe:cancel-execution: ' + err);
            }
        });
        // last: not awaited, the gated handlers wait for it (live.whenAttached)
        live.attach(socket);
    });

    setInterval(() => {
        live.emitToAll(Events.IoEventTypes.ALIVE, { message: 'FUXA server is alive!' });
    }, (settings.heartbeatIntervalSec || 10) * 1000);
}

/**
 * Plugins after the project store is open (docs/specs/018-plugins-in-project-store ADR-002): the
 * recorded plugins this server is missing are installed before the runtime starts. Without the
 * store, the installed plugins are loaded as before. init-plugins-ok is emitted in every case.
 */
function _initPlugins(storeOpen) {
    pluginsStoreKey = storeOpen ? prjstorage.storeKey() : null;
    pluginsInitPromise = plugins.init(settings, logger, storeOpen ? prjstorage.pluginStore() : null).then(result => {
        logger.info('runtime init plugins successful!', true);
        events.emit('init-plugins-ok');
    }).catch(function (err) {
        logger.error('runtime.failed-to-init plugins: ' + (err && err.message ? err.message : err));
        events.emit('init-plugins-ok');
    });
}

/**
 * After a switch to another project store (ADR-004): install the plugins it records and this server
 * is missing, before the runtime starts again. Another project of the same store changes nothing.
 */
async function _syncPluginsWithStore() {
    const storeKeyNow = prjstorage.storeKey();
    if (!storeKeyNow || storeKeyNow === pluginsStoreKey) {
        return false;
    }
    pluginsStoreKey = storeKeyNow;
    logger.info('runtime: the project store changed, checking its recorded plugins', true);
    await plugins.syncWithStore(prjstorage.pluginStore());
    return true;
}

/**
 * Install the plugins recorded in the store that this server is missing, while it runs (spec 019):
 * after another server changed the list, or after the change listener reconnected. One sync at a
 * time (a request during a sync runs once after it). A plugin installed here restarts the runtime
 * when it processes the project, so the devices that need the new driver start.
 */
var pluginsInitPromise = null;
var pluginsSync = { running: false, again: false };
function _syncRecordedPlugins(reason) {
    if (!pluginsInitPromise) {
        return Promise.resolve();       // the plugins start with the current list
    }
    if (pluginsSync.running) {
        pluginsSync.again = true;
        return pluginsSync.running;
    }
    pluginsSync.running = (async () => {
        try {
            await pluginsInitPromise;
            do {
                pluginsSync.again = false;
                const result = await plugins.syncWithStore(prjstorage.pluginStore());
                const installed = result && result.installed || [];
                if (installed.length) {
                    logger.info(`runtime: plugins recorded in the project store installed (${reason}): ${installed.join(', ')}`, true);
                    if (runtimeStarted && processing) {
                        await restart(false);
                    }
                }
            } while (pluginsSync.again);
        } catch (err) {
            logger.error(`runtime: plugin sync failed (${reason}): ${err && err.message ? err.message : err}`);
        } finally {
            pluginsSync.running = false;
        }
    })();
    return pluginsSync.running;
}

function start() {
    runtimeStarted = true;
    gatewayHub && gatewayHub.notifyChanged();
    return project.load().then(async () => {
        if (scale.enabled) {
            // scaled mode: processing starts once the checks pass (scale.onReady), retried meanwhile
            await scale.start();
            if (scale.isReady()) {
                await startProcessing();
            } else {
                await live.reattachAll();
                logger.warn('runtime: scaled mode, waiting for the PostgreSQL project store and Redis', true);
            }
            return true;
        }
        // high availability: the first claim of the lease decides if this server processes the project
        await ha.start();
        if (ha.role() === haModule.Role.active) {
            await startProcessing();
        } else {
            // standby: editor and views only; the running project may have changed: move the clients
            await live.reattachAll();
            logger.info('runtime: standby, the project is processed by the active server', true);
        }
        return true;
    }).catch(function (err) {
        logger.error('runtime.failed-to-start: ' + (err && err.message ? err.message : err));
        throw err;
    });
}

/**
 * Process the open project: project runtimes, devices, alarms, notifications, scripts, jobs and scheduler.
 * Only on the active server (docs/specs/004-high-availability); always with high availability off.
 */
function startProcessing() {
    if (processing) {
        return processingReady;
    }
    processing = true;
    if (scale.enabled) {
        // a failed start is tried again when the checks pass again (scale.onReady)
        processingReady = _startScaled().catch(err => {
            processing = false;
            processingReady = null;
            throw err;
        });
        return processingReady;
    }
    processingReady = (async () => {
        // the projects that run in addition to the open one, before the clients attach to them
        await projectRuntimes.reconcile();
        // the running project may have changed: move the clients to its room
        await live.reattachAll();
        await schedulerInitPromise.then(() => schedulerService.loadSchedulers());
        const results = await Promise.all([
            devices.start().then(() => true, err => logger.error('runtime.failed-to-start-devices: ' + err)),
            alarmsMgr.start().then(() => true, err => logger.error('runtime.failed-to-start-alarms: ' + err)),
            notificatorMgr.start().then(() => true, err => logger.error('runtime.failed-to-start-notificator: ' + err)),
            scriptsMgr.start().then(() => true, err => logger.error('runtime.failed-to-start-scripts: ' + err)),
            jobsMgr.start().then(() => true, err => logger.error('runtime.failed-to-start-jobs: ' + err))
        ]);
        if (results.some(result => result !== true)) {
            throw new Error('runtime: a manager failed to start');
        }
        return true;
    })();
    return processingReady;
}

/**
 * Scaled mode (spec 021 design §4–§5): the node of the open project with its role (runtime/scale/node.js).
 * The projects of runtimeProjects are not run in scaled mode (one project spread over the nodes).
 */
async function _startScaled() {
    if (Array.isArray(settings.runtimeProjects) && settings.runtimeProjects.length) {
        logger.warn('runtime: scaled mode runs only the open project, runtimeProjects is ignored');
    }
    await live.reattachAll();
    await schedulerInitPromise;
    await scale.startNode({
        runtime: runtime,
        project: project,
        projectSource: runningProjectSource,
        devices: devices,
        events: events,
        tagPermission: tagPermission,
        hub: gatewayHub,
        metrics: metrics,
        dispatch: (event) => sendDeviceValuesTo(undefined, event),
        emitToRunning: (name, data) => live.emitToRunning(name, data),
        alarmsStatusChanged: () => updateAlarmsStatus(),
        holder: {
            create: projectRuntimeModule.create,
            daqFactory: daqstorage.create,
            managers: { alarms: alarms.create, notificator: notificator.create, scripts: scripts.create },
            alarmStoreOf: (pid) => (typeof alarms.storeOf === 'function' ? alarms.storeOf(pid) : undefined),
            scheduler: (typeof schedulerService.create === 'function' && typeof schedulerStorage.forProject === 'function')
                ? { create: schedulerService.create, storageOf: (pid) => schedulerStorage.forProject(pid) } : undefined,
            getDeviceSecurity: (name, pid) => prjstorage.getSection(prjstorage.TableType.DEVICESSECURITY, name, pid).then(rows => rows && rows[0])
        }
    });
    return true;
}

/**
 * Stop processing the open project (runtime stop, or this server became standby)
 */
function stopProcessing() {
    if (!processing) {
        return Promise.resolve(true);
    }
    processing = false;
    const previous = processingReady || Promise.resolve();
    processingReady = null;
    if (scale.enabled) {
        return previous.catch(() => {}).then(() => scale.stopNode()).catch(err => {
            logger.error('runtime.failed-to-stop-scaled-node: ' + (err && err.message || err));
        }).then(() => true);
    }
    return previous.catch(() => {}).then(() => Promise.all([
        devices.stop().catch(function (err) {
            logger.error('runtime.failed-to-stop-devices: ' + err);
        }),
        alarmsMgr.stop().catch(function (err) {
            logger.error('runtime.failed-to-stop-alarms: ' + err);
        }),
        notificatorMgr.stop().catch(function (err) {
            logger.error('runtime.failed-to-stop-notificatorMgr: ' + err);
        }),
        scriptsMgr.stop().catch(function (err) {
            logger.error('runtime.failed-to-stop-scriptsMgr: ' + err);
        }),
        schedulerService.stopAllSchedulers().catch(function (err) {
            logger.error('runtime.failed-to-stop-schedulers: ' + err);
        }),
        jobsMgr.stop().catch(function (err) {
            logger.error('runtime.failed-to-stop-jobsMgr: ' + err);
        }),
        (projectRuntimes ? projectRuntimes.stopAll() : Promise.resolve()).catch(function (err) {
            logger.error('runtime.failed-to-stop-project-runtimes: ' + err);
        })
    ])).then(() => true);
}

/**
 * The role of this server changed (high availability lease)
 */
function onHaRoleChange(role) {
    if (role === haModule.Role.active) {
        startProcessing().catch(err => logger.error(`runtime: start as active server failed: ${err && err.message || err}`));
    } else {
        gatewayHub && gatewayHub.closeAll && gatewayHub.closeAll('standby');
        stopProcessing().then(() => live.reattachAll()).catch(err => {
            logger.error(`runtime: stop as standby server failed: ${err && err.message || err}`);
        });
    }
}

function stop() {
    return stopProcessing();
}

/**
 * Process end: give up the high availability lease, so a standby server takes over at once
 */
function shutdown() {
    // the other servers drop the editors of this one at once
    return Promise.resolve(presence.stop()).catch(() => {}).then(() => Promise.all([ha.stop(), scale && scale.stop()]));
}

function update(cmd, data) {
    return new Promise(function (resolve, reject) {
        try {
            gatewayHub && gatewayHub.notifyChanged();
            if (!processing) {
                // standby: the active server applies the change (it is notified through the store)
                resolve(true);
                return;
            }
            const node = cluster();
            if (node) {
                // scaled mode: the owners of the changed devices restart them, the project worker reloads (FR-22)
                node.projectChanged().then(() => resolve(true)).catch(err => {
                    logger.error('runtime: scaled project change: ' + (err && err.message || err));
                    reject(err);
                });
                return;
            }
            if (cmd === project.ProjectDataCmdType.SetDevice) {
                devices.updateDevice(data);
                alarmsMgr.reset();
            } else if (cmd === project.ProjectDataCmdType.DelDevice) {
                devices.removeDevice(data);
                alarmsMgr.reset();
            } else if (cmd === project.ProjectDataCmdType.SetAlarm || cmd === project.ProjectDataCmdType.DelAlarm) {
                alarmsMgr.reset();
                notificatorMgr.reset();
            } else if (cmd === project.ProjectDataCmdType.SetNotification || cmd === project.ProjectDataCmdType.DelNotification) {
                notificatorMgr.reset();
            } else if (cmd === project.ProjectDataCmdType.SetScript) {
                scriptsMgr.updateScript(data);
            } else if (cmd === project.ProjectDataCmdType.DelScript) {
                scriptsMgr.removeScript(data);
            } else if (cmd === project.ProjectDataCmdType.SetView || cmd === project.ProjectDataCmdType.DelView) {
                schedulerInitPromise.then(() => schedulerService.reconcileProjectSchedulers()).then(() => {
                    resolve(true);
                }).catch(err => {
                    logger.error('runtime.failed-to-reconcile-schedulers: ' + err);
                    reject(err);
                });
                return;
            } else if (cmd === project.ProjectDataCmdType.SetReport || cmd === project.ProjectDataCmdType.DelReport) {
                jobsMgr.reset();
            }
            resolve(true);
        } catch (err) {
            if (err.stack) {
                logger.error(err.stack);
            } else {
                logger.error(err);
            }
            reject();
        }
    });
}

/**
 * Apply the security settings stored with the users (PostgreSQL), or store this server's when there are none.
 * A change initializes the authentication again; security turned on or a new secret signs out the signed in users.
 * Errors are logged: the current values stay. Resolve the sync result or null
 * @param {*} reason for the log
 */
async function _syncSecurity(reason) {
    if (typeof users.syncSecurity !== 'function') {
        return null;
    }
    try {
        const result = await users.syncSecurity();
        if (result && result.source === 'seeded') {
            logger.info(`runtime: security settings stored with the users (${reason})`, true);
        }
        if (result && result.changed) {
            logger.info(`runtime: security settings of the users store applied (${reason})`, true);
            if (api && typeof api.reloadAuth === 'function') {
                api.reloadAuth();
            }
            if (result.signOut) {
                signOutUsers();
            }
        }
        return result;
    } catch (err) {
        logger.error(`runtime: security settings sync failed (${reason}): ${err && err.message ? err.message : err}`);
        return null;
    }
}

/**
 * Store the security settings with the users (PostgreSQL), see docs/specs/006-security-in-project-store
 */
function saveSecurity() {
    return typeof users.saveSecurity === 'function' ? users.saveSecurity() : Promise.resolve(false);
}

/**
 * The signed in clients must sign in again (security turned on, new secret): told and disconnected
 */
function signOutUsers() {
    if (!settings || !settings.secureEnabled) {
        return 0;
    }
    const count = live.signOutAuthenticated(Events.IoEventTypes.USERS_STORE_CHANGED);
    logger.info(`runtime: ${count} signed in client(s) must sign in again`, true);
    return count;
}

function _usersStoreKey() {
    try {
        return typeof users.storeKey === 'function' ? users.storeKey(settings) : null;
    } catch (err) {
        logger.error(`runtime: users store key failed ${err}`);
        return null;
    }
}

/**
 * The tokens are of the users store in use: return true when it replaced another one
 */
function _setTokensUsersStore(key) {
    if (key && api && api.authJwt && typeof api.authJwt.setUsersStore === 'function') {
        return api.authJwt.setUsersStore(key);
    }
    return false;
}

/**
 * The users store changed (project storage switched to another database): the signed in users were of the
 * previous store, they must sign in again with the users of this one (their tokens are no longer valid)
 */
function _signOutUsersOfOtherStore() {
    if (!settings || !settings.secureEnabled) {
        return;
    }
    const count = live.signOutAuthenticated(Events.IoEventTypes.USERS_STORE_CHANGED);
    logger.info(`runtime: users store changed, ${count} signed in client(s) must sign in again`, true);
}

function restart(clear) {
    return new Promise(function (resolve, reject) {
        try {
            stop().then(async function () {
                if (clear) {
                    alarmsMgr.clear();
                    notificatorMgr.clear();
                }
                // the users store can change with the project storage (PostgreSQL / SQLite, another database or schema)
                const usersStoreKeyNow = _usersStoreKey();
                if (usersStoreKey !== usersStoreKeyNow) {
                    usersStoreKey = usersStoreKeyNow;
                    await users.reload();
                    await _syncSecurity('users store changed');
                    if (_setTokensUsersStore(usersStoreKey)) {
                        _signOutUsersOfOtherStore();
                    }
                }
                logger.info('runtime.update-project: stopped!', true);
                await _syncPluginsWithStore();
                start().then(function () {
                    logger.info('runtime.update-project: restart!');
                    resolve(true);
                }).catch(function (err) {
                    logger.error('runtime.update-project-start: ' + err);
                    reject();
                });
            }).catch(function (err) {
                logger.error('runtime.update-project-stop: ' + err);
                reject();
            });
        } catch (err) {
            if (err.stack) {
                logger.error(err.stack);
            } else {
                logger.error(err);
            }
            reject();
        }
    });
}


/**
 * Project changed by another FUXA instance on the same storage (PostgreSQL NOTIFY)
 * The changes are collected for EXTERNAL_CHANGE_DELAY ms (a project save writes several tables), then:
 * reload the project and update only the devices / managers that use the changed tables
 * (see project/external-change.js), a full restart only when the listener reconnected.
 * Then the clients reload the project.
 * @param {*} change { tables, reconnected }
 */
function onProjectStorageChange(change) {
    if (change && change.plugins) {
        // plugin list of the store changed by another FUXA (spec 019): not the project
        _syncRecordedPlugins('changed by another FUXA');
        return;
    }
    if (change && change.security) {
        // security settings changed by another FUXA on the same users store: not the project
        _syncSecurity('changed by another FUXA');
        return;
    }
    gatewayHub && gatewayHub.notifyChanged();
    if (change && Array.isArray(change.otherProjects)) {
        // only other projects changed: the open project is untouched, their project runtimes reload
        if (projectRuntimes) {
            change.otherProjects.forEach(pid => projectRuntimes.reloadProject(pid).catch(err => {
                logger.error(`runtime: reload of project runtime ${pid} failed: ${err && err.message ? err.message : err}`);
            }));
        }
        return;
    }
    (change && change.tables || []).forEach(table => externalChange.tables.add(table));
    if (change && change.reconnected) {
        externalChange.reconnected = true;
        _syncRecordedPlugins('listener reconnected');     // a plugin notice may be lost
    }
    if (!change || !change.scoped) {
        externalChange.unscoped = true;     // may concern the project runtimes too
    }
    clearTimeout(externalChange.timer);
    externalChange.timer = setTimeout(_applyExternalChange, EXTERNAL_CHANGE_DELAY);
}

async function _applyExternalChange() {
    externalChange.timer = null;
    if (!runtimeStarted) {
        // the start loads the current project
        externalChange.tables.clear();
        return;
    }
    if (externalChange.running) {
        externalChange.timer = setTimeout(_applyExternalChange, EXTERNAL_CHANGE_DELAY);
        return;
    }
    const tables = Array.from(externalChange.tables);
    const reconnected = externalChange.reconnected;
    const unscoped = externalChange.unscoped;
    externalChange.tables.clear();
    externalChange.reconnected = false;
    externalChange.unscoped = false;
    if (!tables.length) {
        return;
    }
    externalChange.running = true;
    try {
        // listener reconnected: notifications may be lost, what changed is unknown, restart
        logger.info(`runtime: project changed by another FUXA instance (${reconnected ? 'listener reconnected' : tables.join(', ')}), ` +
            (reconnected ? 'restart' : 'reload project'), true);
        if (reconnected) {
            await restart(false);
        } else if (!processing) {
            // standby: only the project data, for the editor and the views
            await project.load();
        } else if (cluster()) {
            // scaled mode: every node reloads the project, a worker restarts only the devices it runs (FR-22)
            await project.load();
            const applied = await cluster().projectChanged();
            if (applied.updated.length || applied.removed.length) {
                logger.info(`runtime: applied the external change, devices restarted: [${applied.updated.join(', ')}]` +
                    `, stopped: [${applied.removed.join(', ')}]`, true);
            }
        } else {
            const applied = await externalChangeApply.applyExternalChange(tables, {
                project: project, devices: devices, alarmsMgr: alarmsMgr, notificatorMgr: notificatorMgr,
                scriptsMgr: scriptsMgr, jobsMgr: jobsMgr
            });
            if (applied.devices.updated.length || applied.devices.removed.length || applied.reset.length) {
                logger.info(`runtime: applied the external change, devices restarted: [${applied.devices.updated.join(', ')}]` +
                    `, removed: [${applied.devices.removed.join(', ')}], reset: [${applied.reset.join(', ')}]`, true);
            }
            await schedulerInitPromise.then(() => schedulerService.reconcileProjectSchedulers());
        }
        // a change without project ids (older versions, not project-scoped): the project runtimes reload too
        if (projectRuntimes && (unscoped || reconnected)) {
            await projectRuntimes.reloadAll();
        }
        live.emitToRunning(Events.IoEventTypes.PROJECT_CHANGED, { tables: tables, project: live.runningProject() });
    } catch (err) {
        logger.error(`runtime: reload of the project changed by another FUXA instance failed! ${err && err.message ? err.message : err}`);
    } finally {
        externalChange.running = false;
    }
}

function updateDevice(event) {
    console.log('emit updateDevice: ' + event);
}

/**
 * Transmit the device values to the clients of the running project
 * @param {*} event
 */
function updateDeviceValues(event) {
    try {
        const node = cluster();
        if (node) {
            // scaled mode: a local device's values go to the bus, the views get them from there
            node.publishLocal(event);
            return;
        }
        sendDeviceValues(event);
        tagsSubscription.forEach((key, value) => {
            if (event.values[value]) {
                events.emit('tag-value:changed', event.values[value]);
            }
        });
    } catch (err) {
        logger.error('Error updating device values: ' + err.message);
    }
}

/**
 * Send device values to the clients of the running project: all of them (broadcastAll)
 * or only the tags each client subscribed to. Used also by the scheduler (runtime.emitDeviceValues).
 * @param {*} event { id: device id, values: { tagId: { id, value, timestamp, quality } } }
 */
function sendDeviceValues(event) {
    sendDeviceValuesTo(undefined, event);
}

/**
 * Send device values to the clients of a project: projectId undefined is the open project,
 * else a project runtime (docs/specs/002-project-runtimes)
 */
function sendDeviceValuesTo(projectId, event) {
    metrics.counter('values.in').inc(event && event.values ? Object.keys(event.values).length : 0);
    const forEachSocket = (projectId === undefined) ? live.forEachSocketInRunning : (fn) => live.forEachSocketInProject(projectId, fn);
    const emit = (projectId === undefined) ? live.emitToRunning : (name, data) => live.emitToProject(projectId, name, data);
    try {
        //!TOFIX
        // Tag read permission: no check here, each socket has its read filter computed at the subscription
        const tp = tagPermissionForProject(projectId);
        const tagPermissionActive = tp.isActive();
        if (settings.broadcastAll === false) {
            // only the subscribed and readable tags, to the sockets of the project room, grouped (spec 021)
            const room = (projectId === undefined) ? live.runningRoom() : liveModule.roomOf(projectId);
            valueDispatcher.push(room, projectId, event);
        } else if (tagPermissionActive && tp.hasRestrictedTags(event.id)) {
            // device with restricted tags: group the sockets with the same not readable tags
            // (same Set per user permission), one payload and one encoding per group
            const groups = new Map();                   // denied Set => [socket]
            forEachSocket((socket) => {
                try {
                    const denied = getSocketReadFilter(socket, tp).denied;
                    let group = groups.get(denied);
                    if (!group) {
                        group = [];
                        groups.set(denied, group);
                    }
                    group.push(socket);
                } catch (err) {
                    logger.error(`${Events.IoEventTypes.DEVICE_VALUES}: ${err.message}`);
                }
            });
            const allTags = Object.values(event.values);
            groups.forEach((groupSockets, denied) => {
                const tags = denied.size ? allTags.filter((tag) => !denied.has(tag.id)) : allTags;
                const data = {
                    id: event.id,
                    values: tagsToSend(tags)
                };
                groupSockets.forEach((socket) => socket.emit(Events.IoEventTypes.DEVICE_VALUES, data));
            });
        } else {
            emit(Events.IoEventTypes.DEVICE_VALUES, {
                id: event.id,
                values: tagsToSend(event.values)
            });
        }
    } catch (err) {
        logger.error('Error sending device values: ' + err.message);
    }
}

/**
 * Return the tag read filter of the socket: computed at the subscription and recomputed only
 * if the permissions changed (version), never at the values change.
 * { version, denied: Set of all not readable tags (shared per user permission), allowed: Set of subscribed readable tags }
 * @param {*} socket
 */
/**
 * The tag-permission index of the socket's project (spec 012): each running project
 * has its own devices manager and its own index; the open project uses the default one.
 */
function tagPermissionOf(socket) {
    const scope = scopeOf(socket);
    return (scope && scope.tagPermission) || tagPermission;
}

function tagPermissionForProject(projectId) {
    if (projectId === undefined) {
        return tagPermission;
    }
    const prt = projectRuntimes && projectRuntimes.get(projectId);
    return (prt && prt.devices && prt.devices.tagPermission) || tagPermission;
}

function getSocketReadFilter(socket, tp) {
    tp = tp || tagPermissionOf(socket);
    const version = tp.getVersion();
    let filter = socket.tagsReadFilter;
    if (!filter || filter.version !== version || filter.tagPermission !== tp) {
        const denied = tp.getDeniedReadAll(getSocketPermission(socket));
        const subscriptions = Array.isArray(socket.tagsClientSubscriptions) ? socket.tagsClientSubscriptions : [];
        filter = {
            version: version,
            tagPermission: tp,
            denied: denied,
            allowed: new Set(denied.size ? subscriptions.filter((id) => !denied.has(id)) : subscriptions)
        };
        socket.tagsReadFilter = filter;
    }
    return filter;
}

function tagsToSend(tags) {
    return Object.values(tags).map(tag => ({
        id: tag.id,
        value: tag.value,
        timestamp: tag.timestamp,
        quality: tag.quality
    }));
}

function subscriptionTagChange(tagid) {
    try {
        tagsSubscription.set(tagid, true);
    } catch (err) {
    }
}

/**
 * Transmit the device status to the clients of the running project
 * @param {*} event
 */
function updateDeviceStatus(event) {
    try {
        if (scale && scale.enabled) {
            // scaled mode: the status reaches the views through the bus (live bridge)
            return;
        }
        live.emitToRunning(Events.IoEventTypes.DEVICE_STATUS, event);
    } catch (err) {
    }
}

/**
 * The running project for the live channel: { id, name }
 */
async function runningProjectSource() {
    const current = prjstorage.getCurrent();
    const name = current ? current.project : '';
    const id = await prjstorage.getProjectId(name);
    return { id: id, name: name || 'default' };
}

function isSocketLiveAdmin(socket) {
    if (!settings || !settings.secureEnabled) {
        return true;
    }
    return !!(socket && (socket.userId === 'admin' || api?.authJwt?.haveAdminPermission?.(socket.userGroups)));
}

/**
 * Permission of the socket user: -1 security off, roles (userRole) or the groups bitmask
 */
function getSocketPermission(socket) {
    if (!settings || !settings.secureEnabled) {
        return -1;
    }
    if (settings.userRole && socket?.userId !== 'admin') {
        return users.getUserCache(socket?.userId);
    }
    return socket?.userGroups;
}

function updateAlarmsStatus(socket, scope) {
    try {
        if (socket) {
            const prt = scope && !scope.open && projectRuntimes ? projectRuntimes.get(scope.projectId) : null;
            const mgr = scope && !scope.open ? (prt && prt.alarmsMgr) : alarmsNow();
            if (!mgr) {
                return;
            }
            mgr.getAlarmsStatus(getSocketPermission(socket)).then(function (result) {
                socket.emit(Events.IoEventTypes.ALARMS_STATUS, result);
            }).catch(function (err) {
                if (err) {
                    logger.error('runtime.failed-to-update-alarms: ' + err);
                }
            });
        } else {
            const mgr = alarmsNow();
            live.forEachSocketInRunning((clientSocket) => {
                mgr.getAlarmsStatus(getSocketPermission(clientSocket)).then(function (result) {
                    clientSocket.emit(Events.IoEventTypes.ALARMS_STATUS, result);
                }).catch(function (err) {
                    if (err) {
                        logger.error('runtime.failed-to-update-alarms: ' + err);
                    }
                });
            });
        }
    } catch (err) {
        logger.error('runtime.failed-to-update-alarms: ' + err);
    }
}

/**
 * The alarms status of a project runtime to the sockets of its room (spec 021 stage 4); the open
 * project goes through updateAlarmsStatus
 * @param {*} projectId
 */
function updateAlarmsStatusOf(projectId) {
    const prt = projectRuntimes && projectRuntimes.get(projectId);
    const mgr = prt && prt.alarmsMgr;
    if (!mgr) {
        return;
    }
    live.forEachSocketInProject(projectId, (clientSocket) => {
        mgr.getAlarmsStatus(getSocketPermission(clientSocket)).then(function (result) {
            clientSocket.emit(Events.IoEventTypes.ALARMS_STATUS, result);
        }).catch(function (err) {
            if (err) {
                logger.error('runtime.failed-to-update-alarms: ' + err);
            }
        });
    });
}

/**
 * Trasmit the scripts console output
 * @param {*} output
 */
function scriptConsoleOutput(output) {
    try {
        live.emitToRunning(Events.IoEventTypes.SCRIPT_CONSOLE, output);
    } catch (err) {
    }
}

/**
 * Trasmit the scripts command to frontend (clients)
 * @param {*} command
 * @param {*} parameters
 */
 function scriptSendCommand(command) {
    try {
        live.emitToRunning(Events.IoEventTypes.SCRIPT_COMMAND, command);
    } catch (err) {
    }
}

/**
 *
 * @param {*} userPermission
 * @param {*} contextPermission script permission could be permission or permissionRoles
 * @param {*} type only for Role enabled and first 8 bitmask
 * @returns true/false
 */
function checkPermissionEnabled(userPermission, contextPermission, type) {
    var admin = (userPermission === -1 || userPermission === 255) ? true : false;
    if (userPermission && userPermission.info && userPermission.info.roles) {
        if (contextPermission && contextPermission[type]) {
            return userPermission.info.roles.some(role => contextPermission[type].includes(role));
        }
    } else if (admin || !contextPermission || (contextPermission & userPermission)) {
        return true;
    }
    return false;
}

/**
 * for Role show/enabled or 16 bitmask (0-7 enabled / 8-15 show)
 * @param {*} userPermission
 * @param {*} contextPermission permission could be permission or permissionRoles
 * @param {*} forceUndefined return true if params are undefined/null/0
 * @param {*} onlyWithPermission return true if context.permissionRoles or context.permission are undefined/null/0
 * @returns { show: true/false, enabled: true/false }
 */
function checkPermission(userPermission, context, forceUndefined = false, onlyWithPermission = false) {
    if (!userPermission && !context) {
        // No user and No context
        return { show: forceUndefined || !settings.secureEnabled, enabled: forceUndefined || !settings.secureEnabled };
    }
    if (userPermission === -1 || userPermission === 255 || utils.isNullOrUndefined(context)) {
        // admin
        return { show: true, enabled: true };
    }
    const contextPermission = settings.userRole ? context.permissionRoles : context.permission;
    if (onlyWithPermission && contextPermission === undefined) {
        // No context permission, should be used only to check items
        return { show: true, enabled: true };
    }
    if (settings.userRole) {
        if (userPermission && !contextPermission) {
            return { show: true, enabled: false };
        }
    } else {
        if (userPermission && !context && !contextPermission) {
            return { show: true, enabled: false };
        }
    }
    var result = { show: false, enabled : false };
    if (settings.userRole) {
        if (userPermission && userPermission.info && userPermission.info.roles) {
            let voidRole = { show: true, enabled: true };
            if (contextPermission.show && contextPermission.show.length) {
                result.show = userPermission.info.roles.some(role => contextPermission.show.includes(role));
                voidRole.show = false;
            }
            if (contextPermission.enabled && contextPermission.enabled.length) {
                result.enabled = userPermission.info.roles.some(role => contextPermission.enabled.includes(role));
                voidRole.enabled = false;
            }
            if (voidRole.show && voidRole.enabled) {
                return voidRole;
            }
        } else {
            result.show = contextPermission && contextPermission.show && contextPermission.show.length ? false : true;
            result.enabled = contextPermission && contextPermission.enabled && contextPermission.enabled.length ? false : true;
        }
    } else {
        if (userPermission) {
            var mask = (contextPermission >> 8);
            result.show = (mask) ? mask & userPermission : 1;
            mask = (contextPermission & 255);
            result.enabled = (mask) ? mask & userPermission : 1;
        } else {
            result.show = contextPermission ? false : true;
            result.enabled = contextPermission ? false : true;
        }
    }
    return result;
}

var runtime = module.exports = {
    init: init,
    project: project,
    users: users,
    plugins: plugins,
    start: start,
    stop: stop,
    update: update,
    restart: restart,
    saveSecurity: saveSecurity,
    signOutUsers: signOutUsers,

    get io() { return io },
    get logger() { return logger },
    get settings() { return settings },
    get devices() { return devicesNow() },
    get daqStorage() { return daqstorage },
    get schedulerStorage() { return schedulerStorage },
    get schedulerService() { return schedulerService },
    get recipeStorage() { return recipeStorage },
    get recipeService() { return recipeService },
    get alarmsMgr() { return alarmsNow() },
    get notificatorMgr() { return notificatorMgr },
    get scriptsMgr() { return scriptsNow() },
    get jobsMgr() { return jobsMgr },
    // scaled mode: on a worker the gateway proxies use the remote hub (spec 021 §5.5)
    get gatewayHub() { const node = cluster(); return node ? node.gatewayHub : gatewayHub },
    get live() { return live },
    get projectRuntimes() { return projectRuntimes },
    get ha() { return ha },
    get scale() { return scale },
    get metrics() { return metrics },
    isProcessing: () => processing,
    shutdown: shutdown,
    emitDeviceValues: sendDeviceValues,
    events: events,
    scriptSendCommand: scriptSendCommand,
    checkPermissionEnabled: checkPermissionEnabled,
    checkPermission: checkPermission,
    get socketPool() { return socketPool },
    get socketMutex() {return socketMutex },
    get apiKeys() { return apiKeys },
    localization: localization
}
