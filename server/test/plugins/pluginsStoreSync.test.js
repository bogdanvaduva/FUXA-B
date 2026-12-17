'use strict';

/**
 * Plugins recorded in the project store (spec 018): seed, install the missing ones at start,
 * recording through the Plugins API, status for the dialog. npm and the device loader are stubbed.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

describe('Plugins recorded in the project store (spec 018)', function () {
    this.timeout(10000);
    let expect, plugins, manager, store, logs, originalLoad, tempDir, loaded;
    const pluginsPath = require.resolve('../../runtime/plugins');

    function fakeManager(installed, direct) {
        const calls = [];
        return {
            calls: calls,
            failures: {},
            getInstalledPackages: () => Object.assign({}, installed),
            getDirectPackages: () => Object.assign({}, direct || {}),
            isRuntimeManaged: (name) => !!installed[name],
            getPaths: () => ({ packageDir: tempDir, runtimeDir: path.join(tempDir, 'runtime') }),
            async installPackage(name, version, options) {
                calls.push(['install', name, version, options]);
                if (this.failures[name]) {
                    throw new Error(this.failures[name]);
                }
                installed[name] = version;
                return version;
            },
            async uninstallPackage(name) {
                calls.push(['uninstall', name]);
                delete installed[name];
            }
        };
    }

    function memoryStore(entries, recorded) {
        const list = new Map((entries || []).map(entry => [entry.name, Object.assign({}, entry)]));
        const state = { recorded: !!recorded, seeds: 0 };
        return {
            state: state,
            list: list,
            getPluginList: async () => ({ recorded: state.recorded, entries: Array.from(list.values()) }),
            setPluginEntry: async (entry) => { list.set(entry.name, Object.assign({}, entry)); },
            removePluginEntry: async (name) => { list.delete(name); },
            seedPluginList: async (seed) => {
                state.seeds++;
                if (state.recorded) {
                    return false;
                }
                seed.forEach(entry => { if (!list.has(entry.name)) { list.set(entry.name, Object.assign({}, entry)); } });
                state.recorded = true;
                return true;
            }
        };
    }

    const logger = () => ({
        info: (m) => logs.push(['info', m]), warn: (m) => logs.push(['warn', m]), error: (m) => logs.push(['error', m])
    });
    const opcua = { name: 'node-opcua', version: '2.149.0', group: 'connection-device', type: 'OPCUA', module: './opcua', custom: false };
    const modbus = { name: 'modbus-serial', version: '8.0.19', group: 'connection-device', type: 'Modbus', module: './modbus', custom: false };
    const custom = { name: '@acme/helper', version: '1.2.3', group: 'service', type: '@acme/helper', module: '', custom: true };

    async function start(installed, options) {
        options = options || {};
        manager = fakeManager(installed, options.direct);
        Object.assign(manager.failures, options.failures || {});
        Module._load = function (request, parent) {
            if (parent && parent.filename === pluginsPath) {
                if (request === '../devices/device') {
                    return { loadPlugin: async (type, module) => { loaded.push([type, module]); } };
                }
                if (request === './npm-runtime-service') {
                    const real = originalLoad.apply(this, arguments);
                    return Object.assign({}, real, { createRuntimeService: () => manager });
                }
            }
            return originalLoad.apply(this, arguments);
        };
        delete require.cache[pluginsPath];
        plugins = require('../../runtime/plugins');
        await plugins.init({ packageDir: tempDir, plugins: options.settings }, logger(), store);
    }

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        logs = [];
        loaded = [];
        originalLoad = Module._load;
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-plugins-sync-'));
    });

    afterEach(() => {
        Module._load = originalLoad;
        delete require.cache[pluginsPath];
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('seeds a store never recorded with the plugins installed on purpose here (AC-5)', async () => {
        store = memoryStore();
        await start({ 'node-opcua': '2.149.0', 'some-transitive-dep': '1.0.0', '@acme/helper': '1.2.3' },
            { direct: { 'node-opcua': '2.149.0', '@acme/helper': '1.2.3' } });
        expect(store.state.recorded).to.equal(true);
        expect(Array.from(store.list.keys()).sort()).to.deep.equal(['@acme/helper', 'node-opcua']);
        expect(store.list.get('node-opcua')).to.include({ version: '2.149.0', group: 'connection-device', type: 'OPCUA', custom: false });
        expect(store.list.get('@acme/helper')).to.include({ group: 'service', custom: true });
        expect(manager.calls).to.deep.equal([]);
        // a recorded store is never seeded again
        const seeds = store.state.seeds;
        await plugins.syncWithStore(store);
        expect(store.state.seeds).to.equal(seeds);
    });

    it('installs the recorded plugins missing here at their version, with the time limit (AC-2, AC-3)', async () => {
        store = memoryStore([opcua, modbus, custom], true);
        await start({ 'modbus-serial': '8.0.19' }, { settings: { installTimeout: 60 } });
        expect(manager.calls).to.deep.equal([
            ['install', '@acme/helper', '1.2.3', { timeoutMs: 60000 }],
            ['install', 'node-opcua', '2.149.0', { timeoutMs: 60000 }]
        ]);
    });

    it('installs nothing when the list matches the installed plugins (AC-7)', async () => {
        store = memoryStore([opcua], true);
        await start({ 'node-opcua': '2.149.0' });
        expect(manager.calls).to.deep.equal([]);
    });

    it('keeps a plugin installed at another version and logs the difference', async () => {
        store = memoryStore([opcua], true);
        await start({ 'node-opcua': '2.150.1' });
        expect(manager.calls).to.deep.equal([]);
        expect(logs.some(([level, m]) => level === 'warn' && m.includes("'node-opcua' is recorded at 2.149.0") && m.includes('2.150.1'))).to.equal(true);
    });

    it('with automatic installation off, installs nothing and logs the missing plugins (AC-6)', async () => {
        store = memoryStore([opcua], true);
        await start({}, { settings: { autoInstall: false } });
        expect(manager.calls).to.deep.equal([]);
        expect(logs.some(([level, m]) => level === 'warn' && m.includes("'node-opcua@2.149.0'") && m.includes('automatic installation is off'))).to.equal(true);
    });

    it('a failed install is logged and shown, the next plugin is still installed, the start goes on (AC-4)', async () => {
        store = memoryStore([opcua, modbus], true);
        await start({}, { failures: { 'modbus-serial': 'npm install timed out after 300 s' } });
        expect(manager.calls.filter(call => call[0] === 'install').map(call => call[1]))
            .to.deep.equal(['modbus-serial', 'node-opcua']);
        expect(logs.some(([level, m]) => level === 'error' && m.includes("installing 'modbus-serial@8.0.19'") && m.includes('timed out'))).to.equal(true);
        const list = await plugins.getPlugins();
        const modbusPlugin = list.find(pg => pg.name === 'modbus-serial');
        expect(modbusPlugin).to.include({ recorded: '8.0.19', installError: 'npm install timed out after 300 s' });
        expect(list.find(pg => pg.name === 'node-opcua')).to.include({ recorded: '2.149.0', installError: '' });
    });

    it('never passes an invalid name or version from the store to npm', async () => {
        store = memoryStore([
            { name: 'evil & calc', version: '1.0.0' },
            { name: 'ok-pkg', version: '1.0.0 || >0' },
            { name: 'Bad', version: '1.0.0' },
            { name: 'fine-pkg', version: 'latest' }
        ], true);
        await start({});
        expect(manager.calls.map(call => call[1])).to.deep.equal(['fine-pkg']);
        expect(logs.filter(([level, m]) => level === 'error' && m.includes('not a valid npm package name'))).to.have.length(3);
    });

    it('records installs and removals made through the Plugins API, not other loads (AC-1)', async () => {
        store = memoryStore([], true);
        await start({});
        await plugins.addPlugin({ name: 'node-opcua', version: '2.149.0' }, { record: true });
        expect(store.list.get('node-opcua')).to.include({ version: '2.149.0', type: 'OPCUA', custom: false });
        await plugins.addPlugin({ name: '@acme/helper', version: '1.2.3' }, { record: true });
        expect(store.list.get('@acme/helper')).to.include({ version: '1.2.3', custom: true });
        await plugins.addPlugin({ name: 'modbus-serial', version: '8.0.19' });
        expect(store.list.has('modbus-serial')).to.equal(false);
        await plugins.removePlugin('node-opcua', { record: true });
        expect(store.list.has('node-opcua')).to.equal(false);
        await plugins.removePlugin('modbus-serial');
        expect(Array.from(store.list.keys())).to.deep.equal(['@acme/helper']);
        // the dialog lists the recorded custom package
        const list = await plugins.getPlugins();
        expect(list.find(pg => pg.name === '@acme/helper')).to.include({ custom: true, recorded: '1.2.3', current: '1.2.3' });
    });

    it('without a store (gateway, store not opened) only the installed plugins are loaded', async () => {
        store = null;
        await start({ 'node-opcua': '2.149.0' });
        expect(manager.calls).to.deep.equal([]);
        const list = await plugins.getPlugins();
        expect(list.find(pg => pg.name === 'node-opcua')).to.include({ current: '2.149.0', recorded: '' });
    });

    it('a store that fails to answer is logged and the start goes on', async () => {
        store = { getPluginList: async () => { throw new Error('connection lost'); } };
        await start({ 'node-opcua': '2.149.0' });
        expect(logs.some(([level, m]) => level === 'error' && m.includes('connection lost'))).to.equal(true);
    });

    // spec 019: the plugins of the devices of a gateway
    it('spec 019: lists the device plugins that device types need, at the recorded version', async () => {
        store = memoryStore([Object.assign({}, opcua, { version: '2.100.0' })], true);
        await start({});
        const needed = plugins.requiredBy(['OPCUA', 'ModbusTCP', 'ModbusRTU', 'WebAPI', 'OPCUA', '', null]);
        expect(needed).to.deep.equal([
            { name: 'node-opcua', version: '2.100.0' },         // recorded in the store
            { name: 'modbus-serial', version: '8.0.19' }        // not recorded: the registry default
        ]);
        expect(plugins.requiredBy(['WebAPI', 'MQTTclient', 'internal'])).to.deep.equal([]);
    });

    it('spec 019: a gateway installs and loads the listed plugins it is missing, at their version', async () => {
        store = null;
        await start({ 'modbus-serial': '8.0.19' });
        loaded = [];
        const result = await plugins.ensureInstalled([{ name: 'node-opcua', version: '2.100.0' }, { name: 'modbus-serial', version: '8.0.19' }]);
        expect(result).to.deep.equal({ installed: ['node-opcua'], missing: [] });
        expect(manager.calls.filter(call => call[0] === 'install').map(call => [call[1], call[2]])).to.deep.equal([['node-opcua', '2.100.0']]);
        expect(loaded).to.deep.include(['OPCUA', './opcua']);
        expect(logs.some(([level, m]) => level === 'info' && m.includes('the list of the main server'))).to.equal(true);
        // nothing missing: nothing installed
        const again = await plugins.ensureInstalled([{ name: 'node-opcua', version: '2.100.0' }]);
        expect(again).to.deep.equal({ installed: [], missing: [] });
    });

    it('spec 019: a gateway honors automatic installation off and never passes an invalid entry to npm', async () => {
        store = null;
        await start({}, { settings: { autoInstall: false } });
        expect(await plugins.ensureInstalled([{ name: 'node-opcua', version: '2.100.0' }])).to.deep.equal({ installed: [], missing: ['node-opcua'] });
        await start({});
        expect(await plugins.ensureInstalled([{ name: 'bad name', version: '1.0.0' }, { name: 'x', version: '1 && evil' }, null]))
            .to.deep.equal({ installed: [], missing: ['bad name', 'x'] });
        expect(manager.calls).to.deep.equal([]);
    });

    it('spec 020: a failed plugin is retried only after the delay; errors are kept on disk and cleared by a success', async () => {
        store = null;
        await start({}, { failures: { 'node-opcua': 'registry not reachable' } });
        const list = [{ name: 'node-opcua', version: '2.149.0' }];
        expect(await plugins.ensureInstalled(list, { retryDelayMs: 60000 })).to.deep.equal({ installed: [], missing: ['node-opcua'] });
        const file = path.join(tempDir, 'plugin-errors.json');
        expect(JSON.parse(fs.readFileSync(file, 'utf8'))['node-opcua']).to.include({ version: '2.149.0', message: 'registry not reachable' });
        // within the delay: npm isn't called again
        await plugins.ensureInstalled(list, { retryDelayMs: 60000 });
        expect(manager.calls.filter(call => call[0] === 'install').length).to.equal(1);
        // without a delay (or once it has passed) it is tried again, and a success clears the error
        delete manager.failures['node-opcua'];
        expect(await plugins.ensureInstalled(list)).to.deep.equal({ installed: ['node-opcua'], missing: [] });
        expect(manager.calls.filter(call => call[0] === 'install').length).to.equal(2);
        expect(JSON.parse(fs.readFileSync(file, 'utf8'))).to.deep.equal({});
    });

    it('spec 020: the errors of a previous run are read back at start (the plugins command shares them)', async () => {
        fs.writeFileSync(path.join(tempDir, 'plugin-errors.json'), JSON.stringify({ 'node-opcua': { version: '2.149.0', message: 'timeout', time: new Date().toISOString() } }));
        store = null;
        await start({});
        expect(plugins.status([{ name: 'node-opcua', version: '2.149.0' }]).failed[0]).to.include({ name: 'node-opcua', error: 'timeout' });
        await plugins.ensureInstalled([{ name: 'node-opcua', version: '2.149.0' }], { retryDelayMs: 60000 });
        expect(manager.calls).to.deep.equal([]);
    });

    it('spec 020: status reports the installed and failed plugins of a list', async () => {
        store = null;
        await start({ 'modbus-serial': '8.0.19' }, { settings: { autoInstall: false } });
        const list = [{ name: 'modbus-serial', version: '8.0.19' }, { name: 'node-opcua', version: '2.149.0' }, { name: 'modbus-serial', version: '8.0.19' }];
        expect(plugins.status(list)).to.deep.equal({
            installed: { 'modbus-serial': '8.0.19' },
            failed: [{ name: 'node-opcua', version: '2.149.0', error: 'automatic installation is off', time: '' }]
        });
        await start({ 'modbus-serial': '8.0.19' });
        expect(plugins.status(list).failed[0].error).to.equal('not installed');
    });

    it('spec 020: the manager gets the registry and offline folder settings', async () => {
        const Module = require('module');
        let received = null;
        const saved = Module._load;
        Module._load = function (request, parent) {
            if (parent && parent.filename === pluginsPath && request === './npm-runtime-service') {
                const real = originalLoad.apply(this, arguments);
                return Object.assign({}, real, { createRuntimeService: (options) => { received = options; return fakeManager({}); } });
            }
            return originalLoad.apply(this, arguments);
        };
        try {
            delete require.cache[pluginsPath];
            plugins = require('../../runtime/plugins');
            await plugins.init({ packageDir: tempDir, plugins: { registry: 'http://mirror/', offlineDir: 'bundles' } }, logger(), null);
            expect(received).to.include({ registry: 'http://mirror/', offlineDir: 'bundles', packageDir: tempDir });
        } finally {
            Module._load = saved;
        }
    });

    // spec 029 (ADR-005): the report chart plugin on Node 22
    const chartCanvas = { name: 'chartjs-node-canvas', version: '5.0.0', group: 'chart-report', type: 'Chart', module: 'chartjs-canvas', dinamic: true };

    it('spec 029: the chart plugin is chart.js 4 + chartjs-node-canvas 5; an older major is outdated', async () => {
        store = memoryStore([], true);
        await start({ 'chart.js': '2.9.4', 'chartjs-node-canvas': '3.2.0', 'node-opcua': '2.150.1' });
        const list = await plugins.getPlugins();
        expect(list.find(pg => pg.name === 'chart.js')).to.include({ version: '4.5.1', current: '2.9.4', outdated: true });
        expect(list.find(pg => pg.name === 'chartjs-node-canvas')).to.include({ version: '5.0.0', current: '3.2.0', outdated: true });
        expect(list.find(pg => pg.name === 'node-opcua')).to.include({ outdated: false }, 'a newer minor is not outdated');
        expect(manager.calls, 'loading at start never updates').to.deep.equal([]);
        expect(plugins.isOutdated({ name: 'chart.js', current: '4.6.0' })).to.equal(false);
        expect(plugins.isOutdated({ name: '@acme/helper', current: '0.1.0', custom: true })).to.equal(false);
    });

    it('spec 029: installing either chart package updates both, chart.js first, and records them', async () => {
        store = memoryStore([], true);
        await start({ 'chart.js': '2.9.4', 'chartjs-node-canvas': '3.2.0' });
        const added = await plugins.addPlugin(Object.assign({}, chartCanvas, { version: '3.2.0' }), { record: true });
        expect(manager.calls.map(c => c.slice(0, 3))).to.deep.equal([
            ['install', 'chart.js', '4.5.1'],
            ['install', 'chartjs-node-canvas', '5.0.0']
        ]);
        expect(added).to.include({ name: 'chartjs-node-canvas', current: '5.0.0' });
        expect(store.list.get('chart.js')).to.include({ version: '4.5.1' });
        expect(store.list.get('chartjs-node-canvas')).to.include({ version: '5.0.0' });
        const list = await plugins.getPlugins();
        expect(list.filter(pg => pg.group === 'chart-report').map(pg => pg.outdated)).to.deep.equal([false, false]);
    });

    it('spec 029: a missing chart plugin installs both; an up-to-date one installs nothing', async () => {
        store = memoryStore([], true);
        await start({});
        await plugins.addPlugin(chartCanvas, { record: true });
        expect(manager.calls.map(c => c[1])).to.deep.equal(['chart.js', 'chartjs-node-canvas']);
        manager.calls.length = 0;
        await plugins.addPlugin({ name: 'chart.js', version: '4.5.1', group: 'chart-report', type: 'Chart', module: './chartjs' }, { record: true });
        expect(manager.calls).to.deep.equal([]);
    });

    it('spec 029: the manager approves the install script of canvas', async () => {
        const Module = require('module');
        let received = null;
        const saved = Module._load;
        Module._load = function (request, parent) {
            if (parent && parent.filename === pluginsPath && request === './npm-runtime-service') {
                const real = originalLoad.apply(this, arguments);
                return Object.assign({}, real, { createRuntimeService: (options) => { received = options; return fakeManager({}); } });
            }
            return originalLoad.apply(this, arguments);
        };
        try {
            delete require.cache[pluginsPath];
            plugins = require('../../runtime/plugins');
            await plugins.init({ packageDir: tempDir }, logger(), null);
            expect(received.allowScripts).to.deep.equal(['canvas']);
        } finally {
            Module._load = saved;
        }
    });
});
