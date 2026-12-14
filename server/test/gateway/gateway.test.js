'use strict';

/**
 * Gateway end to end: a gateway agent (with fake device drivers) connected to the gateway hub of a
 * main server (real HTTP + WebSocket), and the GatewayProxy driver of the main server's running project.
 */

const assert = require('assert');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const hubModule = require('../../runtime/gateway/hub');
const agentModule = require('../../gateway/agent');
const gatewaySettings = require('../../gateway/settings');
const GatewayProxy = require('../../runtime/devices/gatewayproxy');

const API_KEY = 'key-123';

function silentLogger() {
    const logs = [];
    const log = level => (msg) => logs.push(`${level} ${msg}`);
    return { logs, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
}

function waitFor(check, timeout = 3000) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const tick = () => {
            let result;
            try {
                result = check();
            } catch (err) {
                result = false;
            }
            if (result) {
                return resolve(result);
            }
            if (Date.now() - start > timeout) {
                return reject(new Error('timeout waiting for condition'));
            }
            setTimeout(tick, 10);
        };
        tick();
    });
}

/**
 * Fake Device module: every created device is recorded; the test pushes values with emitValues()
 */
function fakeDeviceModule() {
    const created = [];
    return {
        created,
        create: function (data, runtime) {
            if (fakeDeviceModule.refuse && fakeDeviceModule.refuse(data)) {
                return null;            // driver not available (spec 020)
            }
            const dev = {
                data,
                runtime,
                writes: [],
                started: false,
                stopped: false,
                security: undefined,
                lastRead: 0,
                start() { this.started = true; },
                stop() { this.stopped = true; return Promise.resolve(); },
                bindGetProperty(fnc) { this.getProperty = fnc; },
                bindSaveDaqValue() { },
                getStatus() { return 'connect-ok'; },
                lastReadTimestamp() { return this.lastRead; },
                async setValue(tagId, value) { this.writes.push([tagId, value]); return value !== 'fail'; },
                async browse(node) { return [{ id: 'ns=1;s=A', parent: node }]; },
                emitValues(values) {
                    this.lastRead = Date.now();
                    const vars = {};
                    Object.keys(values).forEach(id => { vars[id] = { id, value: values[id] }; });
                    runtime.events.emit('device-value:changed', { id: data.id, values: vars });
                },
            };
            created.push(dev);
            return dev;
        },
    };
}

function device(id, gateway, tags = { t1: { id: 't1', name: 'T1', type: 'number' } }) {
    return { id, name: `dev-${id}`, type: 'ModbusTCP', enabled: true, gateway, tags };
}

describe('Gateway', function () {
    let server, hub, agent, Device, hubLogger, port, cacheFile, projects;
    let activeProject;
    let pluginList = null;              // plugins the hub lists in the config (spec 019), null: none
    let agentPlugins = null;            // plugins module of the agent
    let agentLogger = null;

    async function startHub(options = {}) {
        server = http.createServer();
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        port = server.address().port;
        hubLogger = silentLogger();
        hub = hubModule.create();
        hub.init({
            logger: hubLogger,
            settings: { secureEnabled: options.secureEnabled !== false },
            apiKeys: { getApiKeys: async () => [{ id: 'k1', key: API_KEY, enabled: true }] },
        }, {
            server,
            basePath: '/fuxa',
            configSource: async (gatewayId) => ({
                projects: projects.map(prj => ({
                    id: prj.id, name: prj.name,
                    devices: prj.devices.filter(d => d.gateway === gatewayId).map(d => ({ device: d, security: prj.security && prj.security[d.id] || null })),
                })),
                plugins: pluginList || undefined,
            }),
            activeProjectSource: async () => activeProject,
        });
    }

    function startAgent(overrides = {}) {
        Device = fakeDeviceModule();
        const gw = Object.assign({
            id: 'gw1', apiKey: API_KEY, batchInterval: 20, reconnectMin: 50, reconnectMax: 200,
            rejectUnauthorized: true, cacheFile,
        }, overrides);
        gw.url = gatewaySettings.serverUrl(`http://127.0.0.1:${port}/fuxa`);
        agentLogger = silentLogger();
        agent = agentModule.create({ settings: { workDir: os.tmpdir() }, gateway: gw, logger: agentLogger, plugins: agentPlugins || {}, Device, version: 'test' });
        agent.start();
        return agent;
    }

    function proxyFor(data) {
        const events = new EventEmitter();
        const runtime = { gatewayHub: hub, settings: { role: 'server' }, logger: silentLogger() };
        const proxy = GatewayProxy.create(data, runtime.logger, events, null, runtime);
        proxy.load(data);
        const emitted = { values: [], status: [] };
        events.on('device-value:changed', e => emitted.values.push(JSON.parse(JSON.stringify(e))));
        events.on('device-status:changed', e => emitted.status.push(e.status));
        return { proxy, emitted };
    }

    beforeEach(function () {
        cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-gw-')), 'gateway-config.json');
        activeProject = 1;
        projects = [
            { id: 1, name: '', devices: [device('d1', 'gw1'), device('d2', null)], security: { d1: { name: 'd1', value: '{"uid":"u"}' } } },
            { id: 2, name: 'plant2', devices: [device('d1', 'gw1'), device('d9', 'gw2')] },
        ];
    });

    afterEach(async function () {
        if (agent) {
            await agent.stop();
            agent = null;
        }
        if (hub) {
            hub.close();
            hub = null;
        }
        if (server) {
            await new Promise(resolve => server.close(resolve));
            server = null;
        }
    });

    it('starts only the devices assigned to it, in every project, with their credentials', async function () {
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline());
        await waitFor(() => Device.created.length === 2);
        const keys = Array.from(agent.getDevices().keys()).sort();
        assert.deepStrictEqual(keys, ['1:d1', '2:d1']);
        Device.created.forEach(dev => assert.strictEqual(dev.runtime.settings.role, 'gateway'));
        const prj1 = Device.created.find(dev => agent.getDevices().get('1:d1').dev === dev);
        assert.deepStrictEqual(await prj1.getProperty({ query: 'security', name: 'd1' }), { name: 'd1', value: '{"uid":"u"}' });
        const prj2 = Device.created.find(dev => agent.getDevices().get('2:d1').dev === dev);
        assert.strictEqual(await prj2.getProperty({ query: 'security', name: 'd1' }), undefined);
        assert.strictEqual(hub.list()[0].id, 'gw1');
    });

    it('spec 019: the gateway installs the plugins of its devices listed by the main server before they start', async function () {
        const order = [];
        pluginList = [{ name: 'modbus-serial', version: '8.0.19' }];
        agentPlugins = {
            ensureInstalled: async (list) => {
                order.push(['ensure', JSON.parse(JSON.stringify(list)), Device.created.length]);
                await new Promise(resolve => setTimeout(resolve, 30));      // npm takes time
                return { installed: list.map(entry => entry.name) };
            }
        };
        try {
            await startHub();
            startAgent();
            await waitFor(() => agent.isOnline() && Device.created.length === 2);
            // installed while no device of the config existed yet
            assert.deepStrictEqual(order, [['ensure', [{ name: 'modbus-serial', version: '8.0.19' }], 0]]);
            const created = Device.created.length;
            // a changed list is a new config: sent again, installed again
            pluginList = [{ name: 'modbus-serial', version: '8.0.19' }, { name: 'node-opcua', version: '2.149.0' }];
            hub.notifyChanged();
            await waitFor(() => order.length === 2);
            assert.deepStrictEqual(order[1][1].map(entry => entry.name), ['modbus-serial', 'node-opcua']);
            assert.strictEqual(Device.created.length, created);     // same devices: not restarted
        } finally {
            pluginList = null;
            agentPlugins = null;
        }
    });

    it('spec 019: a config without plugins (older main server) starts the devices as before', async function () {
        const calls = [];
        agentPlugins = { ensureInstalled: async (list) => { calls.push(list); return { installed: [] }; } };
        try {
            await startHub();
            startAgent();
            await waitFor(() => agent.isOnline() && Device.created.length === 2);
            assert.deepStrictEqual(calls, []);
        } finally {
            agentPlugins = null;
        }
    });

    describe('spec 020: local plugins', function () {
        let calls;

        beforeEach(function () {
            calls = [];
            agentPlugins = {
                ensureInstalled: async (list, options) => {
                    calls.push({ list: JSON.parse(JSON.stringify(list)), created: Device ? Device.created.length : 0, options });
                    return { installed: [], missing: [] };
                },
                status: (list) => ({ installed: {}, failed: [] }),
            };
        });

        afterEach(function () {
            agentPlugins = null;
            pluginList = null;
            fakeDeviceModule.refuse = null;
        });

        it('installs the local and the cached lists before the cached devices start, without the main server (AC-1, AC-5)', async function () {
            fs.writeFileSync(cacheFile, JSON.stringify({
                gateway: 'gw1', rev: 'r1',
                projects: [{ id: 1, name: '', devices: [{ device: device('d1', 'gw1'), security: null }] }],
                plugins: [{ name: 'modbus-serial', version: '8.0.19' }],
            }));
            const closed = http.createServer();
            await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
            port = closed.address().port;
            await new Promise(resolve => closed.close(resolve));
            startAgent({ plugins: [{ name: 'node-opcua', version: '2.149.0' }] });
            await waitFor(() => Device.created.length === 1);
            assert.strictEqual(agent.isOnline(), false);
            assert.deepStrictEqual(calls[0].list, [{ name: 'node-opcua', version: '2.149.0' }, { name: 'modbus-serial', version: '8.0.19' }]);
            assert.strictEqual(calls[0].created, 0);
            assert.deepStrictEqual(calls[0].options, { retryDelayMs: 60000 });
        });

        it('installs the local list at start without a cache', async function () {
            const closed = http.createServer();
            await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
            port = closed.address().port;
            await new Promise(resolve => closed.close(resolve));
            startAgent({ plugins: [{ name: 'node-opcua', version: '2.149.0' }] });
            await waitFor(() => calls.length === 1);
            assert.deepStrictEqual(calls[0].list, [{ name: 'node-opcua', version: '2.149.0' }]);
        });

        it('the same config again (restart, reconnection) ensures the plugins again and keeps them in the cache (AC-4)', async function () {
            pluginList = [{ name: 'modbus-serial', version: '8.0.19' }];
            await startHub();
            startAgent();
            await waitFor(() => agent.isOnline() && calls.length === 1);
            assert.deepStrictEqual(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).plugins, pluginList);
            await agent.stop();
            await waitFor(() => hub.list().length === 0);   // the old connection is gone (no duplicate id)
            calls = [];
            startAgent();
            // once from the cache at start, once with the unchanged config of the main server
            await waitFor(() => agent.isOnline() && calls.length === 2);
            calls.forEach(call => assert.deepStrictEqual(call.list, pluginList));
        });

        it('the local version wins over the version of the main server, the difference is logged once (AC-7)', async function () {
            pluginList = [{ name: 'modbus-serial', version: '8.0.19' }, { name: 'node-opcua', version: '2.149.0' }];
            await startHub();
            startAgent({ plugins: [{ name: 'modbus-serial', version: '9.0.0' }] });
            await waitFor(() => agent.isOnline() && calls.some(call => call.list.length === 2));
            assert.deepStrictEqual(calls[calls.length - 1].list, [{ name: 'modbus-serial', version: '9.0.0' }, { name: 'node-opcua', version: '2.149.0' }]);
            const warnings = agentLogger.logs.filter(line => line.startsWith('warn') && line.includes("'modbus-serial' is 9.0.0 in the local list"));
            assert.strictEqual(warnings.length, 1);
        });

        it('a device without its driver is reported, and created again once its plugin got installed; the others keep running (AC-4, AC-6)', async function () {
            let available = false;
            fakeDeviceModule.refuse = data => data.type === 'OPCUA' && !available;
            projects[0].devices[0].type = 'OPCUA';
            agentPlugins = {
                ensureInstalled: async (list) => {
                    calls.push({ list: JSON.parse(JSON.stringify(list)) });
                    if (available) {
                        return { installed: ['node-opcua'], missing: [] };
                    }
                    return { installed: [], missing: ['node-opcua'] };
                },
                status: () => available
                    ? { installed: { 'node-opcua': '2.149.0' }, failed: [] }
                    : { installed: {}, failed: [{ name: 'node-opcua', version: '2.149.0', error: 'registry not reachable', time: 't' }] },
                requiredBy: types => types.includes('OPCUA') ? [{ name: 'node-opcua', version: '2.149.0' }] : [],
            };
            pluginList = [{ name: 'node-opcua', version: '2.149.0' }];
            await startHub();
            startAgent();
            await waitFor(() => agent.isOnline() && Device.created.length === 1);
            assert.strictEqual(agent.getDevices().get('1:d1').dev, null);
            const info = () => hub.list()[0];
            await waitFor(() => info().plugins && info().plugins.failed.length === 1);
            assert.strictEqual(info().plugins.failed[0].error, 'registry not reachable');
            await waitFor(() => info().devices.find(d => d.project === 1 && d.device === 'd1').error);
            assert.match(info().devices.find(d => d.project === 1 && d.device === 'd1').error, /plugin 'node-opcua' not installed \(registry not reachable\)/);
            assert.strictEqual(info().devices.find(d => d.project === 2).error, null);
            const other = agent.getDevices().get('2:d1').dev;

            // the plugin can be installed now: a new config (here: the list changed) installs it
            available = true;
            pluginList = [{ name: 'node-opcua', version: '2.149.0' }, { name: 'modbus-serial', version: '8.0.19' }];
            hub.notifyChanged();
            await waitFor(() => Device.created.length === 2);
            assert.strictEqual(agent.getDevices().get('1:d1').dev.data.type, 'OPCUA');
            assert.strictEqual(agent.getDevices().get('2:d1').dev, other);
            assert.strictEqual(other.stopped, false);
            await waitFor(() => info().plugins.failed.length === 0 && !info().devices.find(d => d.project === 1).error);
        });

        it('an older gateway reports no plugins: null in the list', async function () {
            agentPlugins = null;
            await startHub();
            startAgent();
            await waitFor(() => agent.isOnline() && Device.created.length === 2);
            await new Promise(resolve => setTimeout(resolve, 100));
            assert.strictEqual(hub.list()[0].plugins, null);
        });
    });

    it('forwards the values to the proxy of the running project only, and saves DAQ', async function () {
        await startHub();
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 2);
        const { proxy, emitted } = proxyFor(projects[0].devices[0]);
        const daq = [];
        proxy.bindAddDaq(changed => daq.push(JSON.parse(JSON.stringify(changed))));
        await proxy.connect();
        const dev1 = agent.getDevices().get('1:d1').dev;
        const dev2 = agent.getDevices().get('2:d1').dev;
        dev2.emitValues({ t1: 999 });           // same device id, other project: not for this proxy
        dev1.emitValues({ t1: 42 });
        await waitFor(() => proxy.getValue('t1') && proxy.getValue('t1').value === 42);
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.strictEqual(proxy.getValue('t1').value, 42);
        assert.ok(emitted.values.every(e => e.values.t1.value !== 999));
        assert.strictEqual(daq.length, 1);
        assert.strictEqual(daq[0].t1.value, 42);
        assert.strictEqual(hub.getEntry(2, 'd1').values.t1.value, 999);
        // health makes the read fresh on the main server clock
        await waitFor(() => proxy.lastReadTimestamp() > 0, 4000);
        assert.ok(proxy.isConnected());
    });

    it('writes and browses through the gateway that owns the device', async function () {
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 2);
        const { proxy } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        assert.strictEqual(await proxy.setValue('t1', 7), true);
        assert.strictEqual(await proxy.setValue('t1', 'fail'), false);
        assert.strictEqual(await proxy.setValue('nope', 1), false);
        const dev1 = agent.getDevices().get('1:d1').dev;
        const dev2 = agent.getDevices().get('2:d1').dev;
        assert.deepStrictEqual(dev1.writes, [['t1', 7], ['t1', 'fail']]);
        assert.deepStrictEqual(dev2.writes, []);
        assert.deepStrictEqual(await proxy.browse('root'), [{ id: 'ns=1;s=A', parent: 'root' }]);
        // a device of another gateway cannot be written through this one
        assert.strictEqual(await hub.write('gw1', 2, 'd9', 't1', 1), false);
    });

    it('refuses a wrong API key and a second gateway with the same id', async function () {
        await startHub();
        startAgent({ apiKey: 'wrong' });
        await waitFor(() => hubLogger.logs.some(l => l.includes('invalid API key')));
        assert.strictEqual(agent.isOnline(), false);
        await agent.stop();
        startAgent();
        await waitFor(() => agent.isOnline());
        const first = agent;
        const firstDevice = Device;
        startAgent({ cacheFile: cacheFile + '.2' });
        await waitFor(() => hubLogger.logs.some(l => l.includes('already connected')));
        assert.strictEqual(agent.isOnline(), false);
        await agent.stop();
        agent = first;
        Device = firstDevice;
        assert.strictEqual(first.isOnline(), true);
    });

    it('drops values of devices not assigned to the gateway', async function () {
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline());
        const WebSocket = require('ws');
        // a client posing as gw2 cannot push values of gw1's device
        const ws = new WebSocket(`ws://127.0.0.1:${port}/fuxa/gateway`, { headers: { 'x-gateway-id': 'gw2', 'x-api-key': API_KEY } });
        await new Promise(resolve => ws.on('message', resolve));
        ws.send(JSON.stringify({ t: 'values', items: [{ p: 1, d: 'd1', v: { t1: [666, Date.now()] } }] }));
        await waitFor(() => hubLogger.logs.some(l => l.includes('not assigned to it')));
        assert.strictEqual(hub.getEntry(1, 'd1') && hub.getEntry(1, 'd1').values.t1, undefined);
        ws.close();
    });

    it('applies config changes: device moved to another gateway is stopped, edited one restarted', async function () {
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 2);
        const before = agent.getDevices().get('1:d1').dev;
        projects[0].devices[0].tags.t2 = { id: 't2', name: 'T2', type: 'number' };
        projects[1].devices[0].gateway = 'gw2';
        hub.notifyChanged();
        await waitFor(() => !agent.getDevices().has('2:d1') && agent.getDevices().get('1:d1').dev !== before);
        assert.strictEqual(before.stopped, true);
        assert.ok(agent.getDevices().get('1:d1').dev.data.tags.t2);
    });

    it('marks the proxy offline when the gateway goes away, starts from the cache, resends a snapshot', async function () {
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 2);
        agent.getDevices().get('1:d1').dev.emitValues({ t1: 5 });
        const { proxy, emitted } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        await waitFor(() => proxy.getValue('t1').value === 5);
        await agent.stop();
        await waitFor(() => emitted.status.includes('connect-error'));
        assert.strictEqual(proxy.getValue('t1').value, null);
        assert.strictEqual(proxy.isConnected(), false);
        assert.ok(fs.existsSync(cacheFile));
        if (process.platform !== 'win32') {
            // POSIX permission bits (Windows reports 0o666 for any file)
            assert.strictEqual(fs.statSync(cacheFile).mode & 0o077, 0);
        }

        // main server down: the gateway starts its devices from the cached config
        hub.close();
        await new Promise(resolve => server.close(resolve));
        server = null;
        hub = null;
        startAgent();
        await waitFor(() => Device.created.length === 2);
        assert.strictEqual(agent.isOnline(), false);
        agent.getDevices().get('1:d1').dev.emitValues({ t1: 6 });

        // main server back (new port): snapshot with the current value
        await agent.stop();
        await startHub();
        startAgent();
        await waitFor(() => Device.created.length === 2);
        agent.getDevices().get('1:d1').dev.emitValues({ t1: 8 });
        await waitFor(() => agent.isOnline());
        await waitFor(() => hub.getEntry(1, 'd1') && hub.getEntry(1, 'd1').values.t1.value === 8);
    });

    it('accepts a gateway without API key when the main server has no security', async function () {
        await startHub({ secureEnabled: false });
        startAgent({ apiKey: '' });
        await waitFor(() => agent.isOnline());
    });
});

describe('Gateway settings and proxy selection', function () {
    it('spec 020: parses the local plugin list from the settings or FUXA_GATEWAY_PLUGINS', function () {
        const base = { workDir: os.tmpdir(), gateway: { id: 'gw1', server: 'http://h:1881',
            plugins: ['node-opcua@2.149.0', { name: '@acme/x', version: '1.0.0' }, 'bad', 'x@1 && evil', 'node-opcua@1.0.0'] } };
        const saved = process.env.FUXA_GATEWAY_PLUGINS;
        try {
            delete process.env.FUXA_GATEWAY_PLUGINS;
            let gw = gatewaySettings.resolve(base);
            assert.deepStrictEqual(gw.plugins, [{ name: 'node-opcua', version: '2.149.0' }, { name: '@acme/x', version: '1.0.0' }]);
            assert.deepStrictEqual(gw.invalidPlugins, ['bad', 'x@1 && evil']);
            process.env.FUXA_GATEWAY_PLUGINS = ' @scope/drv@2.0.0 , modbus-serial@8.0.19,';
            gw = gatewaySettings.resolve(base);
            assert.deepStrictEqual(gw.plugins, [{ name: '@scope/drv', version: '2.0.0' }, { name: 'modbus-serial', version: '8.0.19' }]);
            assert.strictEqual(gatewaySettings.parsePluginSpec('@scope/only'), null);
        } finally {
            if (saved === undefined) {
                delete process.env.FUXA_GATEWAY_PLUGINS;
            } else {
                process.env.FUXA_GATEWAY_PLUGINS = saved;
            }
        }
    });

    it('builds the hub URL from the main server URL', function () {
        assert.strictEqual(gatewaySettings.serverUrl('http://host:1881'), 'ws://host:1881/gateway');
        assert.strictEqual(gatewaySettings.serverUrl('https://scada.example.com/fuxa/'), 'wss://scada.example.com/fuxa/gateway');
        assert.strictEqual(gatewaySettings.serverUrl('wss://h/fuxa/gateway'), 'wss://h/fuxa/gateway');
        assert.throws(() => gatewaySettings.serverUrl('ftp://h'));
        assert.throws(() => gatewaySettings.resolve({ gateway: { id: 'bad id', server: 'http://h' } }));
    });

    it('proxies a device with gateway on the main server only, never the server device', function () {
        const server = { settings: { role: 'server' } };
        const gateway = { settings: { role: 'gateway' } };
        assert.strictEqual(GatewayProxy.isProxied({ type: 'ModbusTCP', gateway: 'gw1' }, server), true);
        assert.strictEqual(GatewayProxy.isProxied({ type: 'ModbusTCP', gateway: 'gw1' }, gateway), false);
        assert.strictEqual(GatewayProxy.isProxied({ type: 'ModbusTCP' }, server), false);
        assert.strictEqual(GatewayProxy.isProxied({ type: 'ModbusTCP', gateway: 'bad id' }, server), false);
        assert.strictEqual(GatewayProxy.isProxied({ type: 'FuxaServer', gateway: 'gw1' }, server), false);
    });
});
