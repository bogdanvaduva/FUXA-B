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
        agent = agentModule.create({ settings: { workDir: os.tmpdir() }, gateway: gw, logger: silentLogger(), plugins: agentPlugins || {}, Device, version: 'test' });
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
