/**
 * A node of the scaled mode (docs/specs/021-horizontal-scaling, design §4–§5): wires the bus, the control plane
 * and the role of this server for the open project.
 *
 *  - front (views, sockets, REST): no devices; runtime.devices is the bus devices facade (value cache fed by the
 *    bus, commands to the shard owner), runtime.alarmsMgr / scriptsMgr the bus alarms and scripts facades; the
 *    values, device status, alarms and script events of the workers reach the views through the bus; gateways
 *    connect here and their devices' events are forwarded to the owner.
 *  - worker: no views; runs the devices of the shards the coordinator assigned to it (shard leases with fencing),
 *    publishes their values and events, serves the commands; one worker (project lease) runs the alarms,
 *    notifications, scripts and scheduler of the project; one worker (coordinator) assigns the shards.
 *  - both: everything, with local shortcuts for the devices it owns.
 *
 * Values reach the views only through the bus, also on a 'both' node, so every front shows the same.
 */

'use strict';

const valuesModule = require('./values');
const busDevicesModule = require('./bus-devices');
const busAlarmsModule = require('./bus-alarms');
const liveBridge = require('./live-bridge');
const commandsModule = require('./commands');
const shardsModule = require('./shards');
const coordinatorModule = require('./coordinator');
const nodesModule = require('./nodes');
const projectLeaseModule = require('./project-lease');
const gatewaysModule = require('./gateways');
const { busError } = require('./bus');

const STATUS_REPUBLISH_MS = 10000;

/**
 * @param {*} options {
 *   config, bus, control, logger, metrics, settings,
 *   runtime,                          // the runtime object (context of the project worker)
 *   project,                          // runtime.project: getDevices(), getServer(), getScripts(), readProject(pid)
 *   projectSource: async () => ({ id, name }),
 *   devices,                          // the open project's devices manager (setFilter, stopDevice)
 *   events,                           // runtime events (the local devices)
 *   tagPermission,                    // the open project's tag-permission index
 *   hub,                              // the gateway hub of this server (front) or null
 *   dispatch(event),                  // values to the views of the open project
 *   emitToRunning(name, data),        // an event to the views of the open project
 *   alarmsStatusChanged(),            // the alarms status to the views
 *   holder: { create(options) -> ProjectRuntime, daqFactory, managers, alarmStoreOf, scheduler, getDeviceSecurity }
 *   intervals: { shardsMs, coordinatorMs, leaseMs, cacheMs } (tests)
 * }
 */
function create(options) {
    const cfg = options.config;
    const bus = options.bus;
    const control = options.control;
    const logger = options.logger;
    const isFront = cfg.role !== 'worker';
    const isWorker = cfg.role !== 'front';
    const intervals = options.intervals || {};
    var project = { id: null, name: '' };
    var running = false;
    var holderPrt = null;
    var scripts = [];
    var snapshot = new Map();           // deviceId -> JSON of its definition (project changes)
    var detachWorker = null;
    var statusTimer = null;

    const pid = () => project.id;

    function definitions() {
        const result = Object.assign({}, (options.project.getDevices && options.project.getDevices()) || {});
        const server = options.project.getServer ? options.project.getServer() : null;
        if (server && server.id !== undefined) {
            result[server.id] = server;
        }
        return result;
    }

    // ---- shared pieces ----

    const cache = shardsModule.createCache({ control, definitions, logger, refreshMs: intervals.cacheMs });

    const valuesCache = valuesModule.createFront({
        bus, logger,
        dispatch: (projectId, event) => {
            if (isFront) {
                options.dispatch(event);
            }
            if (holderPrt) {
                holderPrt.context.events.emit('device-value:changed', event);
            }
        },
        emitStatus: (projectId, deviceId, status) => _status({ id: deviceId, status: status }),
        devicesOf: () => Object.keys(definitions())
    });

    const shardWorker = isWorker ? shardsModule.createWorker({
        control, node: cfg.node, config: cfg, logger, projectId: pid, definitions,
        intervalMs: intervals.shardsMs,
        onStart: async (projectId, shard, deviceIds) => {
            const defs = definitions();
            for (const id of deviceIds) {
                if (defs[id]) {
                    options.devices.updateDevice(defs[id]);
                }
            }
            logger.info(`scale: shard ${shard} started here (${deviceIds.length} device(s))`);
        },
        onStop: async (projectId, shard, deviceIds, reason) => {
            for (const id of deviceIds) {
                await options.devices.stopDevice({ id: id, name: id });
            }
            logger.info(`scale: shard ${shard} stopped here (${reason})`);
        }
    }) : null;

    const owns = (projectId, deviceId) => !!shardWorker && Number(projectId) === Number(pid()) && shardWorker.owns(projectId, deviceId);

    const facadeOptions = (tagPermission) => ({
        bus, projectId: pid, values: valuesCache, ownerOf: cache.ownerOf, refreshOwners: cache.refresh,
        local: (projectId, deviceId) => (owns(projectId, deviceId) ? options.devices : null),
        fallback: options.devices, tagPermission, timeoutMs: cfg.commandTimeoutMs, logger
    });

    const devicesFacade = busDevicesModule.create(facadeOptions(options.tagPermission));

    const alarmsFacade = busAlarmsModule.createAlarms({
        bus, projectId: pid, holderOf: cache.holderOf, refreshOwners: cache.refresh, timeoutMs: cfg.commandTimeoutMs,
        checkPermission: (permission, resource) => options.runtime.checkPermission(permission, resource)
    });

    const scriptsFacade = busAlarmsModule.createScripts({
        bus, projectId: pid, holderOf: cache.holderOf, refreshOwners: cache.refresh, getScripts: () => scripts,
        settings: () => options.settings, tagPermission: options.tagPermission, timeoutMs: cfg.commandTimeoutMs
    });

    const commands = commandsModule.create({
        bus, logger, owns,
        devicesOf: (projectId) => (isWorker && Number(projectId) === Number(pid()) ? options.devices : null)
    });
    busAlarmsModule.registerHandlers(commands, (projectId) => (holderPrt && Number(projectId) === Number(pid()) ? {
        alarmsMgr: holderPrt.alarmsMgr, scriptsMgr: holderPrt.scriptsMgr, tagPermission: holderPrt.devices.tagPermission
    } : null));

    const registry = nodesModule.create({
        control, config: cfg, settings: options.settings, logger,
        info: () => ({
            projects: project.id !== null ? [{ id: project.id, name: project.name }] : [],
            health: options.metrics ? options.metrics.snapshot() : {},
            gateways: gatewaysFront ? gatewaysFront.connected() : []
        })
    });

    // ---- front ----

    const bridgeFront = isFront ? liveBridge.createFront({
        bus, logger,
        onDeviceStatus: (projectId, event) => _status(event),
        onAlarms: (projectId, items) => {
            alarmsFacade.setSnapshot(items);
            options.alarmsStatusChanged();
        },
        onScriptConsole: (projectId, data) => options.emitToRunning('script-console', data),
        onScriptCommand: (projectId, data) => options.emitToRunning('script-command', data)
    }) : null;

    const gatewaysFront = isFront && options.hub ? gatewaysModule.createFront({
        bus, hub: options.hub, node: cfg.node, projectId: pid, definitions, ownerOfShard: cache.ownerOfShard, refreshOwners: cache.refresh,
        timeoutMs: cfg.commandTimeoutMs, logger, metrics: options.metrics
    }) : null;

    // ---- worker ----

    const publisher = isWorker ? valuesModule.createPublisher({
        bus, logger, metrics: options.metrics,
        epochOf: (projectId, deviceId) => shardWorker.epochOf(projectId, deviceId)
    }) : null;

    const bridgeWorker = isWorker ? liveBridge.createWorker({
        bus, logger, alarmsOf: () => (holderPrt ? holderPrt.alarmsMgr : null)
    }) : null;

    const remote = isWorker ? gatewaysModule.createRemoteHub({
        bus, base: options.hub, projectId: pid, timeoutMs: cfg.commandTimeoutMs, logger
    }) : null;

    const coordinator = isWorker ? coordinatorModule.create({
        control, node: cfg.node, config: cfg, logger, intervalMs: intervals.coordinatorMs,
        shards: () => {
            const result = [];
            shardsModule.shardsOf(definitions()).forEach((item, shard) => result.push({ projectId: pid(), shard, weight: item.weight }));
            return result;
        }
    }) : null;

    const projectLease = isWorker ? projectLeaseModule.create({
        control, node: cfg.node, config: cfg, logger, projectId: pid, intervalMs: intervals.leaseMs,
        onAcquire: _startProjectWorker,
        onLose: _stopProjectWorker
    }) : null;

    commands.register('gateway-in', async (cmd) => {
        if (!shardWorker || !shardWorker.ownsShard(cmd.projectId, `gw:${cmd.gatewayId}`)) {
            throw busError('no-owner', `the devices of gateway ${cmd.gatewayId} are not run here`);
        }
        return remote.handleIn(cmd);
    });
    commands.register('gateway-out', async (cmd) => {
        if (!gatewaysFront) {
            throw busError('no-owner', 'no gateway hub here');
        }
        return gatewaysFront.handleOut(cmd);
    });

    /**
     * The project worker: alarms, notifications, scripts and scheduler of the project, on the bus devices facade
     */
    async function _startProjectWorker(projectId) {
        if (holderPrt || !options.holder) {
            return;
        }
        const h = options.holder;
        const prt = h.create({
            project: { id: projectId, name: project.name },
            runtime: options.runtime,
            readProject: (id) => options.project.readProject(id),
            getDeviceSecurity: h.getDeviceSecurity,
            devicesFactory: () => busDevicesModule.create(facadeOptions(null)),
            daqFactory: h.daqFactory,
            sendValues: () => {},
            sendStatus: () => {},
            managers: h.managers,
            alarmStoreOf: h.alarmStoreOf,
            sendAlarmsStatus: (id) => bridgeWorker.publishAlarms(id),
            sendScriptConsole: (id, output) => bus.publishEvent(id, 'script-console', output).catch(() => {}),
            sendScriptCommand: (id, command) => bridgeWorker.publishScriptCommand(id, command),
            scheduler: h.scheduler,
            io: null,
            live: null
        });
        holderPrt = prt;
        if (!isFront) {
            await valuesCache.follow(projectId);
        }
        await prt.start();
        await bridgeWorker.publishAlarms(projectId);
    }

    async function _stopProjectWorker(projectId, reason) {
        const prt = holderPrt;
        holderPrt = null;
        if (prt) {
            await prt.stop();
            logger.info(`scale: the alarms, scripts and scheduler of project ${projectId} stopped here (${reason})`);
        }
        if (!isFront && running) {
            valuesCache.unfollow(projectId);
        }
    }

    /**
     * A device status for the views of this front: only a change is sent (the workers publish it again
     * every 10 s for the fronts that started later)
     */
    function _status(event) {
        if (!event || event.id === undefined) {
            return;
        }
        const before = devicesFacade.getDevicesStatus()[event.id];
        devicesFacade.setStatus(event.id, event.status);
        if (isFront && before !== event.status) {
            options.emitToRunning('device-status', event);
        }
    }

    function _republishStatus() {
        const statuses = options.devices.getDevicesStatus ? options.devices.getDevicesStatus() : {};
        Object.keys(statuses).forEach(id => {
            if (owns(pid(), id)) {
                bus.publishEvent(pid(), 'device-status', { id: id, status: statuses[id] }).catch(() => {});
            }
        });
    }

    async function _loadScripts() {
        try {
            scripts = (await options.project.getScripts()) || [];
        } catch (err) {
            scripts = [];
        }
    }

    function _snapshot() {
        const map = new Map();
        Object.entries(definitions()).forEach(([id, device]) => map.set(String(id), JSON.stringify(device)));
        return map;
    }

    // ---- lifecycle ----

    async function start() {
        if (running) {
            return;
        }
        running = true;
        project = await options.projectSource();
        project = { id: Number(project.id), name: project.name };
        snapshot = _snapshot();
        await _loadScripts();
        await control.init();
        await registry.start();
        await cache.start();
        devicesFacade.init(options.runtime);
        await devicesFacade.start();
        await commands.start();
        if (isWorker) {
            options.devices.setFilter((device) => owns(pid(), device.id));
            await options.devices.start();
            detachWorker = bridgeWorker.attach(pid(), options.events);
            remote.setDevices(pid(), definitions());
            await remote.start();
            shardWorker.start();
            coordinator.start();
            projectLease.start();
            statusTimer = setInterval(_republishStatus, STATUS_REPUBLISH_MS);
            statusTimer.unref && statusTimer.unref();
        }
        if (isFront) {
            await valuesCache.follow(pid());
            await bridgeFront.follow(pid());
            gatewaysFront && await gatewaysFront.start();
        }
        logger.info(`scale: node ${cfg.node} (${cfg.role}) runs project '${project.name}' (${project.id})`, true);
    }

    async function stop() {
        if (!running) {
            return;
        }
        running = false;
        clearInterval(statusTimer);
        statusTimer = null;
        if (gatewaysFront) {
            await gatewaysFront.stop();
        }
        if (isWorker) {
            await projectLease.stop();
            await coordinator.stop();
            await shardWorker.stop();
            remote.stop();
            detachWorker && detachWorker();
            detachWorker = null;
            await options.devices.stop().catch(() => {});
            options.devices.setFilter(null);
        }
        bridgeFront && bridgeFront.close();
        valuesCache.close();
        commands.stop();
        cache.stop();
        await registry.stop();
    }

    /**
     * The project definition changed (editor on this node, or another node through the store): the devices
     * of the held shards follow, the facades rebuild, the project worker reloads (FR-22, AC-15)
     */
    async function projectChanged() {
        if (!running) {
            return { updated: [], removed: [] };
        }
        const before = snapshot;
        snapshot = _snapshot();
        await _loadScripts();
        devicesFacade.update();
        const updated = [];
        const removed = [];
        if (isWorker) {
            const defs = definitions();
            const moved = new Set();
            shardWorker.syncDevices().forEach(change => {
                change.added.forEach(id => { moved.add(id); updated.push(id); options.devices.updateDevice(defs[id]); });
                change.removed.forEach(id => { moved.add(id); removed.push(id); options.devices.stopDevice({ id: id, name: id }); });
            });
            snapshot.forEach((json, id) => {
                if (!moved.has(id) && before.get(id) !== json && owns(pid(), id)) {
                    updated.push(id);
                    options.devices.updateDevice(defs[id]);
                }
            });
            before.forEach((json, id) => {
                if (!snapshot.has(id) && options.devices.runs && options.devices.runs(id)) {
                    removed.push(id);
                    options.devices.stopDevice({ id: id, name: id });
                }
            });
            remote.setDevices(pid(), defs);
            if (coordinator.isActive()) {
                coordinator.tick().then(() => shardWorker.tick());
            }
            if (holderPrt) {
                await holderPrt.reload();
            }
        }
        if (gatewaysFront) {
            gatewaysFront.refresh();
        }
        return { updated, removed };
    }

    /**
     * Values of a local device (worker): to the bus only, the views get them from there
     */
    function publishLocal(event) {
        if (publisher && running && event && owns(pid(), event.id)) {
            return publisher.publish(pid(), event);
        }
        return Promise.resolve(null);
    }

    return {
        start, stop, projectChanged, publishLocal,
        status: () => registry.status(),
        get devices() { return devicesFacade; },
        get alarmsMgr() { return alarmsFacade; },
        get scriptsMgr() { return scriptsFacade; },
        get gatewayHub() { return remote ? remote.hub : options.hub; },
        get projectWorker() { return holderPrt; },
        get project() { return project; },
        isFront: () => isFront,
        isWorker: () => isWorker,
        isCoordinator: () => !!coordinator && coordinator.isActive(),
        isProjectWorker: () => !!holderPrt,
        held: () => (shardWorker ? shardWorker.held() : []),
        parts: { cache, valuesCache, shardWorker, coordinator, projectLease, registry, commands, gatewaysFront, remote }
    };
}

module.exports = { create };
