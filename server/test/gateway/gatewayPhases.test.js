'use strict';

/**
 * Gateway completion (spec 011): API key bound to a gateway id, OPC UA node attributes through
 * the gateway, scale scripts running on the gateway, and backfill of the values read while
 * disconnected. Real hub + agent + GatewayProxy, fake device drivers.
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
const deviceUtils = require('../../runtime/devices/device-utils');

function silentLogger() {
    const logs = [];
    const log = level => (msg) => logs.push(`${level} ${msg}`);
    return { logs, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
}

function waitFor(check, timeout = 6000) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const tick = () => {
            let result;
            try { result = check(); } catch (err) { result = false; }
            if (result) return resolve(result);
            if (Date.now() - start > timeout) return reject(new Error('timeout waiting for condition'));
            setTimeout(tick, 10);
        };
        tick();
    });
}

/**
 * Fake drivers: values go through device-utils scaling with the runtime the agent gave them
 * (so scale scripts run exactly as with a real driver), writes record the raw engineering value.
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
                lastRead: 0,
                current: {},
                start() { this.started = true; },
                stop() { return Promise.resolve(); },
                bindGetProperty(fnc) { this.getProperty = fnc; },
                bindSaveDaqValue() { },
                getStatus() { return 'connect-ok'; },
                lastReadTimestamp() { return this.lastRead; },
                getValue(id) { return id in this.current ? { id, value: this.current[id] } : null; },
                getTagProperty(id) { return data.tags[id] || null; },
                async setValue(tagId, value) {
                    const tag = data.tags[tagId];
                    const raw = await deviceUtils.tagRawCalculator(value, tag, runtime);
                    this.writes.push([tagId, raw]);
                    return true;
                },
                async browse(node) { return [{ id: 'ns=1;s=A', parent: node }]; },
                async readNodeAttribute(node) { return { node: node, value: 'attr-ok' }; },
                async emitValues(values) {
                    this.lastRead = Date.now();
                    Object.assign(this.current, values);
                    const vars = {};
                    for (const id of Object.keys(values)) {
                        const value = await deviceUtils.tagValueCompose(values[id], null, data.tags[id], runtime);
                        vars[id] = { id, value };
                    }
                    runtime.events.emit('device-value:changed', { id: data.id, values: vars });
                },
            };
            created.push(dev);
            return dev;
        },
    };
}

function device(id, gateway, tags) {
    return {
        id, name: `dev-${id}`, type: 'OPCUA', enabled: true, gateway,
        tags: tags || { t1: { id: 't1', name: 'T1', type: 'number' } }
    };
}

describe('Gateway completion (011)', function () {
    let server, hub, agent, Device, hubLogger, agentLogger, port, cacheFile, projects, hubState;

    async function startHub(options = {}) {
        server = http.createServer();
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        port = server.address().port;
        hubLogger = silentLogger();
        hubState = { active: true };
        hub = hubModule.create();
        hub.init({
            logger: hubLogger,
            settings: { secureEnabled: true },
            apiKeys: { getApiKeys: async () => options.apiKeys || [{ id: 'k1', key: 'key-123', enabled: true }] },
        }, {
            server,
            basePath: '/fuxa',
            accepts: options.accepts === false ? () => hubState.active : undefined,
            configSource: async (gatewayId) => ({
                projects: projects.map(prj => ({
                    id: prj.id, name: prj.name,
                    devices: prj.devices.filter(d => d.gateway === gatewayId).map(d => ({ device: d, security: null })),
                    scripts: prj.scripts || [],
                })),
            }),
            activeProjectSource: async () => 1,
        });
    }

    function startAgent(overrides = {}) {
        Device = fakeDeviceModule();
        agentLogger = silentLogger();
        const gw = Object.assign({
            id: 'gw1', apiKey: 'key-123', batchInterval: 20, reconnectMin: 50, reconnectMax: 200,
            rejectUnauthorized: true, cacheFile, backfillMax: 10000,
        }, overrides);
        gw.url = gatewaySettings.serverUrl(`http://127.0.0.1:${port}/fuxa`);
        gw.urls = [gw.url];
        agent = agentModule.create({ settings: { workDir: os.tmpdir() }, gateway: gw, logger: agentLogger, plugins: {}, Device, version: 'test' });
        agent.start();
        return agent;
    }

    function proxyFor(data) {
        const events = new EventEmitter();
        const runtime = { gatewayHub: hub, settings: { role: 'server' }, logger: silentLogger() };
        const proxy = GatewayProxy.create(data, runtime.logger, events, null, runtime);
        proxy.load(data);
        const daq = [];
        proxy.bindAddDaq(changed => daq.push(JSON.parse(JSON.stringify(changed))));
        return { proxy, daq };
    }

    beforeEach(function () {
        cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-gw011-')), 'gateway-config.json');
        projects = [{ id: 1, name: '', devices: [device('d1', 'gw1')] }];
    });

    afterEach(async function () {
        if (agent) { await agent.stop(); agent = null; }
        if (hub) { hub.close(); hub = null; }
        if (server) { await new Promise(resolve => server.close(resolve)); server = null; }
    });

    it('AC-4: a key bound to a gateway is accepted only for that gateway, an unbound key for any', async function () {
        await startHub({
            apiKeys: [
                { id: 'k1', key: 'bound-key', enabled: true, gateway: 'gw-bound' },
                { id: 'k2', key: 'free-key', enabled: true },
            ]
        });
        // bound key with the wrong gateway id: refused
        startAgent({ id: 'gw1', apiKey: 'bound-key' });
        await waitFor(() => hubLogger.logs.some(l => l.includes('bound to gateway')));
        assert.strictEqual(agent.isOnline(), false);
        await agent.stop();
        // bound key with its gateway id: connected
        startAgent({ id: 'gw-bound', apiKey: 'bound-key' });
        await waitFor(() => agent.isOnline());
        await agent.stop();
        // unbound key with any gateway id: connected
        startAgent({ id: 'gw-any', apiKey: 'free-key' });
        await waitFor(() => agent.isOnline());
    });

    it('AC-5: a node attribute is read through the gateway', async function () {
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline());
        const { proxy } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        assert.deepStrictEqual(await proxy.readAttribute('ns=1;s=A'), { node: 'ns=1;s=A', value: 'attr-ok' });
    });

    it('AC-3: scale read/write scripts run on the gateway', async function () {
        projects[0].devices[0].tags.t1.scaleReadFunction = 's-read';
        projects[0].devices[0].tags.t1.scaleWriteFunction = 's-write';
        projects[0].scripts = [
            { id: 's-read', name: 'scaleRead', code: 'return value * 10;', parameters: [{ name: 'value' }] },
            { id: 's-write', name: 'scaleWrite', code: 'return value / 10;', parameters: [{ name: 'value' }] },
        ];
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 1);
        const { proxy } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        const dev = Device.created[0];
        await dev.emitValues({ t1: 4 });
        await waitFor(() => proxy.getValue('t1') && proxy.getValue('t1').value === 40);
        assert.strictEqual(await proxy.setValue('t1', 50), true);
        assert.deepStrictEqual(dev.writes, [['t1', 5]]);
    });

    it('scale scripts with the same name in two projects run the code of their own project', async function () {
        const mk = (scriptId) => ({ id: 'd1', name: 'dev-d1', type: 'OPCUA', enabled: true, gateway: 'gw1',
            tags: { t1_d1: { id: 't1_d1', name: 'T1', type: 'number', scaleReadFunction: scriptId } } });
        projects = [
            { id: 1, name: '', devices: [mk('s1')], scripts: [{ id: 's1', name: 'scaleIt', code: 'return value * 10;', parameters: [{ name: 'value' }] }] },
            { id: 2, name: '', devices: [mk('s2')], scripts: [{ id: 's2', name: 'scaleIt', code: 'return value * 100;', parameters: [{ name: 'value' }] }] },
        ];
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 2);
        const dev1 = agent.getDevices().get('1:d1').dev;
        const dev2 = agent.getDevices().get('2:d1').dev;
        await dev1.emitValues({ t1_d1: 2 });
        await dev2.emitValues({ t1_d1: 2 });
        await waitFor(() => hub.getEntry(1, 'd1') && hub.getEntry(1, 'd1').values.t1_d1.value === 20);
        await waitFor(() => hub.getEntry(2, 'd1') && hub.getEntry(2, 'd1').values.t1_d1.value === 200);
    });

    it('AC-5 (014): scale scripts can use the gateway-local $getTag/$setTag system functions', async function () {
        projects[0].devices[0].tags.t1.scaleReadFunction = 's-sum';
        projects[0].devices[0].tags.t1.scaleWriteFunction = 's-set';
        projects[0].devices[0].tags.t2 = { id: 't2', name: 'T2', type: 'number' };
        projects[0].scripts = [
            { id: 's-sum', name: 'scaleSum', code: "return value + $getTag('t2');", parameters: [{ name: 'value' }] },
            { id: 's-set', name: 'scaleSet', code: "await $setTag('t2', value); return value;", parameters: [{ name: 'value' }] },
        ];
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 1);
        const { proxy } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        const dev = Device.created[0];
        await dev.emitValues({ t1: 1, t2: 5 });
        await waitFor(() => proxy.getValue('t1') && proxy.getValue('t1').value === 6);
        assert.strictEqual(await proxy.setValue('t1', 7), true);
        await waitFor(() => dev.writes.some(w => w[0] === 't2' && w[1] === 7));
    });

    it('AC-1: values read while disconnected are backfilled to DAQ on reconnect, live value is the latest', async function () {
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub({ accepts: false });
        startAgent({ reconnectMin: 120, reconnectMax: 200 });
        await waitFor(() => agent.isOnline());
        const { proxy, daq } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        const dev = agent.getDevices().get('1:d1').dev;
        await dev.emitValues({ t1: 1 });
        await waitFor(() => proxy.getValue('t1').value === 1);
        daq.length = 0;

        // disconnect: the server refuses (standby) and closes the gateway socket
        hubState.active = false;
        hub.closeAll('test offline');
        await waitFor(() => !agent.isOnline());
        await dev.emitValues({ t1: 2 });
        await new Promise(resolve => setTimeout(resolve, 80));
        await dev.emitValues({ t1: 3 });
        await new Promise(resolve => setTimeout(resolve, 80));

        // reconnect: buffered samples go to DAQ, the snapshot sets the live value
        hubState.active = true;
        await waitFor(() => agent.isOnline());
        await waitFor(() => proxy.getValue('t1').value === 3);
        await waitFor(() => daq.length >= 2);
        const backfilled = daq.map(entry => entry.t1.value);
        assert.ok(backfilled.includes(2) && backfilled.includes(3), `backfilled ${JSON.stringify(backfilled)}`);
        assert.ok(daq.every(entry => entry.t1.timestamp > 0));
        assert.strictEqual(proxy.getValue('t1').value, 3);
    });

    it('AC-2: backfill overflow drops the oldest samples and warns', async function () {
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub({ accepts: false });
        startAgent({ reconnectMin: 120, reconnectMax: 200, backfillMax: 2 });
        await waitFor(() => agent.isOnline());
        const { proxy, daq } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        const dev = agent.getDevices().get('1:d1').dev;

        hubState.active = false;
        hub.closeAll('test offline');
        await waitFor(() => !agent.isOnline());
        for (const value of [10, 11, 12, 13]) {
            await dev.emitValues({ t1: value });
            await new Promise(resolve => setTimeout(resolve, 60));
        }
        assert.ok(agentLogger.logs.some(l => l.includes('backfill buffer full')), JSON.stringify(agentLogger.logs));

        hubState.active = true;
        await waitFor(() => agent.isOnline());
        await waitFor(() => daq.length >= 2);
        const backfilled = daq.map(entry => entry.t1.value);
        assert.ok(!backfilled.includes(10) && !backfilled.includes(11), `oldest dropped: ${JSON.stringify(backfilled)}`);
        assert.ok(backfilled.includes(12) && backfilled.includes(13));
        assert.strictEqual(proxy.getValue('t1').value, 13);
    });

    it('AC-2 (012): buffered samples survive a gateway restart (persisted backfill file)', async function () {
        const backfillFile = cacheFile + '.backfill';
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub({ accepts: false });
        startAgent({ reconnectMin: 120, reconnectMax: 200, backfillFile });
        await waitFor(() => agent.isOnline());
        const { proxy, daq } = proxyFor(projects[0].devices[0]);
        await proxy.connect();
        const dev = agent.getDevices().get('1:d1').dev;
        await dev.emitValues({ t1: 1 });
        await waitFor(() => proxy.getValue('t1').value === 1);
        daq.length = 0;

        hubState.active = false;
        hub.closeAll('test offline');
        await waitFor(() => !agent.isOnline());
        await dev.emitValues({ t1: 2 });
        await new Promise(resolve => setTimeout(resolve, 80));
        await dev.emitValues({ t1: 3 });
        await new Promise(resolve => setTimeout(resolve, 80));
        assert.ok(fs.existsSync(backfillFile) && fs.readFileSync(backfillFile, 'utf8').trim().length > 0);

        // gateway restart: new agent, same files; the buffer is reloaded and backfilled
        await agent.stop();
        hubState.active = true;
        startAgent({ reconnectMin: 120, reconnectMax: 200, backfillFile });
        await waitFor(() => agent.isOnline());
        await waitFor(() => daq.length >= 2);
        const backfilled = daq.map(entry => entry.t1.value);
        assert.ok(backfilled.includes(2) && backfilled.includes(3), `backfilled ${JSON.stringify(backfilled)}`);
        // the restarted agent's devices have not emitted yet: the snapshot carries no values,
        // so emit the current value again and check the live path after the restart
        await agent.getDevices().get('1:d1').dev.emitValues({ t1: 3 });
        await waitFor(() => proxy.getValue('t1').value === 3);
        assert.strictEqual(fs.readFileSync(backfillFile, 'utf8').trim(), '', 'backfill file truncated after send');
    });
});
