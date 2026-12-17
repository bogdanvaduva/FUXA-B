/*
* Plugins manager: add and remove npm package
*/

'use strict';
var fs = require('fs');
const path = require('path');
var device = require('../devices/device');
const { createRuntimeService, listInstalledPackages, listLegacyPackages, isValidPackageSpec } = require('./npm-runtime-service');
const installErrorsModule = require('./install-errors');
var events = require("../events").create();

var settings;                   // Application settings
var logger;                     // Application logger
var manager;
var store = null;               // plugin list of the open project store (spec 018), or null
var recorded = {};              // name → entry of the store list (last read)
var errorStore = installErrorsModule.create(null);  // name → { version, message, time } of the last failed install (spec 020: on disk)
const MISSING_AUTOINSTALL_OFF = 'automatic installation is off';
const DEFAULT_INSTALL_TIMEOUT_S = 300;

/**
 * Plugins supported
 */
const PluginGroupType = {
    connectionDevice: 'connection-device',
    connectionDatabase: 'connection-database',
    chartReport: 'chart-report',
    service: 'service',
}

var plugins = createDefaultPlugins();


/**
 * Init plugin resource
 * With the plugin store of the open project store (spec 018), the recorded plugins this server
 * is missing are installed first; then every installed plugin is loaded. Always resolves.
 * @param {*} _settings
 * @param {*} log
 * @param {*} pluginStore { getPluginList, setPluginEntry, removePluginEntry, seedPluginList } or null
 */
function init(_settings, log, pluginStore) {
    settings = _settings;
    logger = log;
    const options = _pluginsSettings();
    manager = createRuntimeService({ packageDir: settings.packageDir, logger, registry: options.registry, offlineDir: options.offlineDir,
        allowScripts: ALLOWED_INSTALL_SCRIPTS });
    errorStore = installErrorsModule.create(settings.packageDir);
    return syncWithStore(pluginStore);
}

/**
 * Bring the installed plugins in line with the plugin list of the project store (spec 018):
 * seed the list once, install the recorded plugins missing here (settings.plugins.autoInstall,
 * time limit settings.plugins.installTimeout), then load the installed plugins. Never rejects:
 * a store or install failure is logged and the plugins start from what is installed.
 * Also called by the runtime after a switch to another project store (ADR-004), and when another
 * server changed the plugin list of the store (spec 019).
 * Resolves { installed: [names] }, the plugins installed from the list by this call.
 */
async function syncWithStore(pluginStore) {
    store = pluginStore || null;
    recorded = {};
    let installed = [];
    if (store) {
        try {
            let list = await store.getPluginList();
            if (!list.recorded) {
                const entries = _localEntries();
                if (await store.seedPluginList(entries)) {
                    logger.info(`plugins: ${entries.length} installed plugin(s) recorded in the project store`, true);
                }
                list = await store.getPluginList();
            }
            (list.entries || []).forEach((entry) => { recorded[entry.name] = entry; });
            installed = await _installMissing(list.entries || []);
        } catch (err) {
            logger.error(`plugins: the plugin list of the project store is not available, the installed plugins are used: ${err && err.message ? err.message : err}`);
        }
    }
    plugins = _checkPluginsSupported();
    try {
        await _loadInstalled();
    } catch (err) {
        logger.error(`plugins: loading the installed plugins failed: ${err && err.message ? err.message : err}`);
    }
    return { installed: installed };
}

function _pluginsSettings() {
    const value = (settings && settings.plugins) || {};
    const timeout = Number(value.installTimeout);
    return {
        autoInstall: value.autoInstall !== false,
        timeoutMs: (Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_INSTALL_TIMEOUT_S) * 1000,
        registry: typeof value.registry === 'string' ? value.registry : '',
        offlineDir: typeof value.offlineDir === 'string' ? value.offlineDir : ''
    };
}

/**
 * The recorded plugins missing on this server, installed at their recorded version (FR-3, FR-4)
 * @param {*} installOptions { retryDelayMs }: a plugin that failed less than this ago is skipped (spec 020)
 */
async function _installMissing(entries, where = 'the project store', installOptions) {
    const options = _pluginsSettings();
    const retryDelayMs = installOptions && installOptions.retryDelayMs > 0 ? installOptions.retryDelayMs : 0;
    const local = _scanInstalledPlugins();
    const installed = Object.assign({}, local.rootPackages, local.runtimePackages);
    const sorted = entries.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const done = [];
    for (const entry of sorted) {
        if (!_validEntry(entry)) {
            errorStore.set(entry && entry.name ? String(entry.name) : '?', entry && entry.version, `invalid name or version in ${where}`);
            logger.error(`plugins: '${entry && entry.name}@${entry && entry.version}' of ${where} is not a valid npm package name and version, not installed`);
            continue;
        }
        const current = installed[entry.name];
        if (current) {
            if (entry.version && entry.version !== 'latest' && current !== entry.version) {
                logger.warn(`plugins: '${entry.name}' is recorded at ${entry.version} in ${where}, ${current} is installed here (kept)`);
            }
            continue;
        }
        if (!options.autoInstall) {
            logger.warn(`plugins: '${entry.name}@${entry.version}' is recorded in ${where} but not installed here (automatic installation is off)`);
            continue;
        }
        if (retryDelayMs) {
            const last = errorStore.get()[entry.name];
            if (last && Date.now() - Date.parse(last.time) < retryDelayMs) {
                continue;               // failed a moment ago: tried again later
            }
        }
        logger.info(`plugins: installing '${entry.name}@${entry.version}' recorded in ${where}`, true);
        try {
            const version = await manager.installPackage(entry.name, entry.version, { timeoutMs: options.timeoutMs });
            errorStore.clear(entry.name);
            done.push(entry.name);
            logger.info(`plugins: '${entry.name}' ${version} installed from ${where}`, true);
        } catch (err) {
            const message = err && err.message ? err.message : String(err);
            errorStore.set(entry.name, entry.version, message);
            logger.error(`plugins: installing '${entry.name}@${entry.version}' from ${where} failed: ${message}`);
        }
    }
    return done;
}

/**
 * The device plugins that devices of these types need (spec 019), as [{ name, version }]: the version
 * recorded in the project store, else the one installed here, else the default of the registry.
 * Used by the main server to send a gateway the plugins of its devices.
 */
function requiredBy(deviceTypes) {
    const registry = _checkPluginsSupported();
    const needed = {};
    (deviceTypes || []).forEach((type) => {
        if (!type) {
            return;
        }
        let found = null;
        Object.values(registry).forEach((pg) => {
            if ((pg.group === PluginGroupType.connectionDevice || pg.group === PluginGroupType.connectionDatabase)
                && String(type).startsWith(pg.type)) {
                found = pg;
            }
        });
        if (found && !needed[found.name]) {
            const entry = recorded[found.name];
            const version = (entry && entry.version) || found.current || found.version;
            needed[found.name] = { name: found.name, version: version };
        }
    });
    return Object.values(needed).filter(_validEntry);
}

/**
 * Install the plugins of the list missing here and load them (a gateway, spec 019), with the same
 * rules as the list of the project store (settings.plugins.autoInstall, installTimeout, errors kept).
 * @param {*} options { retryDelayMs, where }: spec 020, a plugin that failed less than retryDelayMs ago is skipped
 * Never rejects. Resolves { installed: [names], missing: [names still not installed] }.
 */
async function ensureInstalled(entries, options) {
    options = options || {};
    let installed = [];
    const list = (entries || []).map(entry => ({ name: entry && entry.name, version: entry && entry.version }));
    try {
        installed = await _installMissing(list, options.where || 'the list of the main server', options);
    } catch (err) {
        logger.error(`plugins: installing the plugins of the devices failed: ${err && err.message ? err.message : err}`);
    }
    if (installed.length) {
        const registry = _checkPluginsSupported();
        for (const name of installed) {
            const pg = registry[name];
            if (pg && pg.current) {
                try {
                    await addPlugin(pg, { installed: registry, refreshInstalled: false });
                } catch (err) {
                    logger.error(`plugins: loading '${name}' failed: ${err && err.message ? err.message : err}`);
                }
            }
        }
        plugins = _checkPluginsSupported();
    }
    const here = _installedVersions();
    const missing = list.filter(entry => entry.name && !here[entry.name]).map(entry => entry.name);
    return { installed: installed, missing: missing };
}

/**
 * The state of the plugins of a list on this server (spec 020, reported by a gateway):
 * { installed: { name: version }, failed: [{ name, version, error, time }] }
 */
function status(entries) {
    const here = _installedVersions();
    const errors = errorStore.get();
    const autoInstall = _pluginsSettings().autoInstall;
    const result = { installed: {}, failed: [] };
    const seen = new Set();
    (entries || []).forEach((entry) => {
        if (!entry || typeof entry.name !== 'string' || seen.has(entry.name)) {
            return;
        }
        seen.add(entry.name);
        if (here[entry.name]) {
            result.installed[entry.name] = here[entry.name];
            return;
        }
        const error = errors[entry.name];
        result.failed.push({
            name: entry.name,
            version: entry.version || '',
            error: error ? error.message : (autoInstall ? 'not installed' : MISSING_AUTOINSTALL_OFF),
            time: error ? error.time : ''
        });
    });
    return result;
}

/** name → version of every package installed here (node_modules of the server and plugin runtime) */
function _installedVersions() {
    const local = _scanInstalledPlugins();
    return Object.assign({}, local.rootPackages, local.runtimePackages);
}

/** The plugins installed on purpose in this server's plugin runtime, as list entries (seed, ADR-003) */
function _localEntries() {
    const registry = createDefaultPlugins();
    const entries = {};
    const direct = manager && manager.getDirectPackages ? manager.getDirectPackages() : {};
    Object.entries(direct).forEach(([name, version]) => {
        entries[name] = _entryOf(registry, name, version);
    });
    const legacy = manager && manager.getPaths ? listLegacyPackages(manager.getPaths().packageDir) : {};
    Object.entries(legacy).forEach(([name, version]) => {
        if (registry[name] && !entries[name]) {
            entries[name] = _entryOf(registry, name, version);
        }
    });
    return Object.values(entries).filter(_validEntry);
}

function _entryOf(registry, name, version) {
    const known = registry[name];
    return known
        ? { name: name, version: version, group: known.group, type: known.type, module: known.module, custom: false }
        : { name: name, version: version, group: PluginGroupType.service, type: name, module: '', custom: true };
}

/** npm package name and an exact version or dist-tag (no ranges: npm runs through cmd.exe on Windows) */
function _validEntry(entry) {
    return !!entry && isValidPackageSpec(entry.name, entry.version);
}

async function _recordAdded(normalized) {
    if (!store) {
        return;
    }
    const entry = {
        name: normalized.name, version: normalized.current || normalized.version || '', group: normalized.group,
        type: normalized.type, module: normalized.module || '', custom: !!normalized.custom
    };
    try {
        await store.setPluginEntry(entry);
        recorded[entry.name] = entry;
    } catch (err) {
        logger.error(`plugins: '${entry.name}' not recorded in the project store: ${err && err.message ? err.message : err}`);
    }
}

async function _recordRemoved(name) {
    if (!store) {
        return;
    }
    try {
        await store.removePluginEntry(name);
        delete recorded[name];
    } catch (err) {
        logger.error(`plugins: '${name}' not removed from the project store list: ${err && err.message ? err.message : err}`);
    }
}

/** Load every installed plugin (device drivers register their module), as before spec 018 */
function _loadInstalled() {
    return new Promise(function (resolve, reject) {
        plugins = _checkPluginsSupported();
        // define the event listener to check if ready
        var checkInstalled = function () {
            var waiting = 0;
            Object.values(plugins).forEach((pg) => {
                if (pg.current && events.listenerCount(pg.name)) {
                    waiting++;
                }
            });
            if (!waiting) {
                resolve();
            }
        }
        var towait = false;
        Object.values(plugins).forEach(async (pg) => {
            if (pg.current) {
                towait = true;
                events.once(pg.name, checkInstalled);
            }
        });
        if (!towait) {
            resolve();
        }
        // add plugins
        const installedSnapshot = plugins;
        Object.values(plugins).forEach(async (pg) => {
            if (pg.current) {
                await addPlugin(pg, { installed: installedSnapshot, refreshInstalled: false }).then(result => {
                    logger.info(`plugin-installed ${pg.name} ${pg.current}`, true);
                    events.emit(pg.name);
                }).catch(function (err) {
                    logger.error(`plugins.add-plugin error! ${err}`);
                    events.emit(pg.name);
                });
            }
        });
    });
}

/**
 * Get the plugin
 */
function getPlugin(type) {
    var plugin;
    Object.values(plugins).forEach((pg) => {
        if (type && type.startsWith(pg.type)) {
            plugin = pg;
        }
    });
    return plugin;
}

/**
 * Get the plugin list
 */
function getPlugins() {
    return new Promise(function (resolve, reject) {
        var plg = _checkPluginsSupported();
        const list = Object.values(plg).map((pg) => _withStatus(pg));
        // recorded plugins the registry doesn't know (custom packages), spec 018
        const runtimePackages = manager ? manager.getInstalledPackages() : {};
        Object.values(recorded).forEach((entry) => {
            if (!plg[entry.name]) {
                const custom = new Plugin(entry.name, entry.module || '', entry.type || entry.name, entry.version,
                    entry.group || PluginGroupType.service, true);
                custom.custom = true;
                custom.dynamicPackage = true;
                custom.current = runtimePackages[entry.name] || '';
                custom.canRemove = !!(custom.current && manager && manager.isRuntimeManaged(entry.name));
                list.push(_withStatus(custom));
            }
        });
        if (list.length > 0) {
            resolve(list);
        } else {
            resolve();
        }

    });
}

function _withStatus(pg) {
    const entry = recorded[pg.name];
    const error = errorStore.get()[pg.name];
    return Object.assign(pg, {
        recorded: entry ? (entry.version || '') : '',
        installError: error ? error.message : '',
        outdated: isOutdated(pg)
    });
}

/**
 * spec 029 (ADR-005): a registry plugin installed at a lower major version than the registry's, offered as an
 * update (the report chart plugin moved from chart.js 2 to 4)
 */
function isOutdated(pg) {
    if (!pg || pg.custom || !pg.current) {
        return false;
    }
    const known = createDefaultPlugins()[pg.name];
    const wanted = known ? known.version : '';
    const major = text => {
        const match = /^(\d+)\.\d+\.\d+/.exec(String(text || ''));
        return match ? Number(match[1]) : null;
    };
    const current = major(pg.current), target = major(wanted);
    return current !== null && target !== null && current < target;
}

/**
 * Install plugin, install
 */
async function addPlugin(plugin, options) {
    const addOptions = _normalizeAddPluginOptions(options);
    const normalized = _normalizePlugin(plugin);
    if (!normalized) {
        throw new Error('Invalid plugin');
    }
    // spec 029 (ADR-005): only an install asked from the Plugins page (record) installs the companion package or
    // updates an outdated one; loading the installed plugins at start never installs anything
    const explicit = !!addOptions.record;
    if (explicit && normalized.group === PluginGroupType.chartReport && !addOptions.single) {
        // the two packages of the report chart plugin, chart.js first (npm refuses
        // chartjs-node-canvas 5 next to chart.js 2: peer conflict)
        const registry = createDefaultPlugins();
        let asked = null;
        for (const name of CHART_REPORT_PACKAGES) {
            const added = await addPlugin(registry[name], Object.assign({}, addOptions, { single: true, installed: undefined }));
            if (name === normalized.name) {
                asked = added;
            }
        }
        return asked || normalized;
    }
    const installed = addOptions.installed || _checkPluginsSupported();
    const current = installed[normalized.name];
    const isInstalled = current && current.current;
    const needsRuntimeInstall = normalized.pkg || normalized.dynamicPackage || !isInstalled;
    const outdated = explicit && !!isInstalled && isOutdated(current);

    if ((needsRuntimeInstall && !isInstalled) || outdated) {
        if (outdated) {
            const known = createDefaultPlugins()[normalized.name];
            normalized.version = known ? known.version : normalized.version;
        }
        normalized.current = await manager.installPackage(normalized.name, normalized.version);
        normalized.pkg = true;
    } else if (current) {
        normalized.current = current.current;
        normalized.pkg = current.pkg;
    }

    if (normalized.group !== PluginGroupType.service && normalized.module && normalized.type) {
        await device.loadPlugin(normalized.type, normalized.module);
    }
    plugins[normalized.name] = normalized;
    if (addOptions.refreshInstalled !== false) {
        plugins = _checkPluginsSupported();
    }
    if (addOptions.record) {
        errorStore.clear(normalized.name);
        await _recordAdded(normalized);
    }
    return normalized;
}

/**
 * Remove plugin, uninstall
 */
function removePlugin(plugin, options) {
    return new Promise(async function (resolve, reject) {
        try {
            const normalized = _normalizePlugin(plugin);
            if (!normalized) {
                reject(new Error('Invalid plugin'));
                return;
            }
            if (!manager.isRuntimeManaged(normalized.name)) {
                reject(new Error(`Package '${normalized.name}' is not installed in the isolated runtime`));
                return;
            }
            await manager.uninstallPackage(normalized.name);
            plugins = _checkPluginsSupported();
            if (options && options.record) {
                await _recordRemoved(normalized.name);
            }
            resolve();
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Get the supported plugins list by check in node_modules if installed
 */
function _checkPluginsSupported() {
    const registry = createDefaultPlugins();
    Object.values(registry).forEach((pg) => {
        pg.current = '';
        pg.canRemove = false;
    });
    const installed = _scanInstalledPlugins();
    const rootPackages = installed.rootPackages;
    Object.entries(rootPackages).forEach(([name, version]) => {
        if (registry[name]) {
            registry[name].current = version;
        }
    });

    const runtimePackages = installed.runtimePackages;
    Object.entries(runtimePackages).forEach(([name, version]) => {
        if (!registry[name]) {
            return;
        }
        registry[name].current = version;
        registry[name].pkg = true;
        registry[name].dynamicPackage = true;
        registry[name].canRemove = installed.runtimeManagedNames.has(name);
    });

    plugins = registry;
    return registry;
}

function _scanInstalledPlugins() {
    const rootModules = _getRootNodeModules();
    const rootPackages = listInstalledPackages(rootModules);
    const runtimePackages = manager ? manager.getInstalledPackages() : {};
    const runtimePaths = manager ? manager.getPaths() : null;
    const runtimeManagedNames = new Set(
        runtimePaths ? Object.keys(listInstalledPackages(runtimePaths.runtimeDir)) : []
    );
    return {
        rootPackages,
        runtimePackages,
        runtimeManagedNames,
    };
}

function _getRootNodeModules() {
    let modulePath = path.resolve(__dirname, '../../node_modules');
    if (!fs.existsSync(modulePath)) {
        modulePath = path.resolve(__dirname, '../../../node_modules');
    }
    return modulePath;
}

function _normalizePlugin(plugin) {
    if (!plugin) {
        return null;
    }
    if (typeof plugin === 'string') {
        return plugins[plugin] || new Plugin(plugin, '', plugin, 'latest', PluginGroupType.service, true);
    }
    if (plugin.name && plugins[plugin.name]) {
        const knownPlugin = plugins[plugin.name];
        return Object.assign(new Plugin(
            knownPlugin.name,
            knownPlugin.module,
            knownPlugin.type,
            plugin.version || knownPlugin.version,
            plugin.group || knownPlugin.group,
            true
        ), knownPlugin, plugin);
    }
    if (plugin.name) {
        const customPlugin = new Plugin(
            plugin.name,
            plugin.module || '',
            plugin.type || plugin.name,
            plugin.version || 'latest',
            plugin.group || PluginGroupType.service,
            true
        );
        customPlugin.custom = true;
        customPlugin.dynamicPackage = true;
        return Object.assign(customPlugin, plugin);
    }
    return null;
}

function _normalizeAddPluginOptions(options) {
    if (options === true || options === false || options === undefined || options === null) {
        return {};
    }
    return options;
}

function createDefaultPlugins() {
    const registry = {};
    registry['node-opcua'] = new Plugin('node-opcua', './opcua', 'OPCUA', '2.149.0', PluginGroupType.connectionDevice, true);
    registry['modbus-serial'] = new Plugin('modbus-serial', './modbus', 'Modbus', '8.0.19', PluginGroupType.connectionDevice, true);
    registry['node-bacnet'] = new Plugin('node-bacnet', './bacnet', 'BACnet', '0.2.4', PluginGroupType.connectionDevice, true);
    registry['node-snap7'] = new Plugin('node-snap7', './s7', 'SiemensS7', '1.0.9', PluginGroupType.connectionDevice, true);
    registry['ads-client'] = new Plugin('ads-client', './adsclient', 'ADSclient', '2.1.0', PluginGroupType.connectionDevice, true);
    registry['nodepccc'] = new Plugin('nodepccc', './ethernetip', 'EthernetIP', '0.1.17', PluginGroupType.connectionDevice, true);
    registry['st-ethernet-ip'] = new Plugin('st-ethernet-ip', './genericethernetip', 'GenericEthernetIP', '2.7.5', PluginGroupType.connectionDevice, true);
    registry['omron-ethernet-ip'] = new Plugin('omron-ethernet-ip', './omron-ethernetip', 'OmronEthernetIP', '0.0.2', PluginGroupType.connectionDevice, true);
    registry['odbc'] = new Plugin('odbc', './odbc', 'ODBC', '2.4.9', PluginGroupType.connectionDatabase, true);
    // spec 029 (ADR-005): chart.js 4 / chartjs-node-canvas 5 (canvas 3 has binaries for Node 22; canvas 2 had none)
    registry['chart.js'] = new Plugin('chart.js', './chartjs', 'Chart', '4.5.1', PluginGroupType.chartReport, true);
    registry['chartjs-node-canvas'] = new Plugin('chartjs-node-canvas', 'chartjs-canvas', 'Chart', '5.0.0', PluginGroupType.chartReport, true);
    registry['onoff'] = new Plugin('onoff', './gpio', 'GPIO', '6.0.3', PluginGroupType.connectionDevice, true);
    registry['node-webcam'] = new Plugin('node-webcam', './webcam', 'WebCam', '0.8.2', PluginGroupType.connectionDevice, true);
    registry['mcprotocol'] = new Plugin('mcprotocol', './melsec', 'MELSEC', '0.1.2', PluginGroupType.connectionDevice, true);
    registry['node-red'] = new Plugin('node-red', './node-red', 'node-red', '4.1.18', PluginGroupType.service, true);
    registry['redis'] = new Plugin('redis', './redis', 'REDIS', '5.8.2', PluginGroupType.connectionDevice, true);
    registry['net-snmp'] = new Plugin('net-snmp', './snmp', 'SNMP', '3.29.2', PluginGroupType.connectionDevice, true);
    return registry;
}

/** spec 029: the packages of the report chart plugin, in install order */
const CHART_REPORT_PACKAGES = ['chart.js', 'chartjs-node-canvas'];
/** spec 029: packages whose install script npm may run (canvas downloads its binary in it) */
const ALLOWED_INSTALL_SCRIPTS = ['canvas'];

module.exports = {
    init: init,
    isOutdated: isOutdated,
    getPlugin: getPlugin,
    getPlugins: getPlugins,
    addPlugin: addPlugin,
    removePlugin: removePlugin,
    syncWithStore: syncWithStore,
    requiredBy: requiredBy,
    ensureInstalled: ensureInstalled,
    status: status,

    get manager() { return manager },
};

function Plugin(name, module, type, version, group, dinamic) {
    this.name = name;
    this.module = module;
    this.type = type;
    this.version = version;
    this.current = '';
    this.pkg = false;
    this.group = group;
    this.dinamic = false || dinamic;
    this.dynamicPackage = false;
    this.custom = false;
    this.canRemove = false;
}
