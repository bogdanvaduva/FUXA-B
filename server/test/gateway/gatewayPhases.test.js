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

    it('system functions of a scale script see only the devices of its own project (copied projects share ids)', async function () {
        const mk = () => ({ id: 'd1', name: 'dev-d1', type: 'OPCUA', enabled: true, gateway: 'gw1',
            tags: { t1: { id: 't1', name: 'T1', type: 'number', scaleReadFunction: 's1' }, t2: { id: 't2', name: 'T2', type: 'number' } } });
        const script = { id: 's1', name: 'scaleSum', code: "return value + $getTag('t2');", parameters: [{ name: 'value' }] };
        projects = [
            { id: 1, name: '', devices: [mk()], scripts: [script] },
            { id: 2, name: 'copy', devices: [mk()], scripts: [script] },
        ];
        await startHub();
        startAgent();
        await waitFor(() => agent.isOnline() && Device.created.length === 2);
        const dev1 = agent.getDevices().get('1:d1').dev;
        const dev2 = agent.getDevices().get('2:d1').dev;
        await dev1.emitValues({ t2: 5 });
        await dev2.emitValues({ t2: 50 });
        await dev1.emitValues({ t1: 1 });
        await dev2.emitValues({ t1: 2 });
        await waitFor(() => hub.getEntry(1, 'd1') && hub.getEntry(1, 'd1').values.t1 && hub.getEntry(1, 'd1').values.t1.value === 6);
        await waitFor(() => hub.getEntry(2, 'd1') && hub.getEntry(2, 'd1').values.t1 && hub.getEntry(2, 'd1').values.t1.value === 52);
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

    it('a backfill sample goes to DAQ but never replaces the current value in the hub', async function () {
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub();
        const { proxy, daq } = proxyFor(projects[0].devices[0]);
        const WebSocket = require('ws');
        const ws = new WebSocket(`ws://127.0.0.1:${port}/fuxa/gateway`, { headers: { 'x-gateway-id': 'gw1', 'x-api-key': 'key-123' } });
        try {
            await new Promise(resolve => ws.once('message', resolve));      // config
            const now = Date.now();
            ws.send(JSON.stringify({ t: 'values', snapshot: true, items: [{ p: 1, d: 'd1', v: { t1: [7, now] } }] }));
            await waitFor(() => hub.getEntry(1, 'd1') && hub.getEntry(1, 'd1').values.t1);
            await proxy.connect();
            ws.send(JSON.stringify({ t: 'backfill', items: [{ p: 1, d: 'd1', v: { t1: [1, now - 60000] } }] }));
            await waitFor(() => daq.some(entry => entry.t1 && entry.t1.value === 1));
            assert.strictEqual(hub.getEntry(1, 'd1').values.t1.value, 7);
            assert.strictEqual(proxy.getValue('t1').value, 7);
        } finally {
            ws.close();
        }
    });

    it('spec 016: a backfill chunk sent again (confirmation lost) is not stored twice, also after a reconnection', async function () {
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub();
        const { proxy, daq } = proxyFor(projects[0].devices[0]);
        const WebSocket = require('ws');
        const open = async () => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/fuxa/gateway`, { headers: { 'x-gateway-id': 'gw1', 'x-api-key': 'key-123' } });
            await new Promise(resolve => ws.once('message', resolve));      // config
            return ws;
        };
        const now = Date.now();
        const chunk = { t: 'backfill', seq: 1, items: [{ p: 1, d: 'd1', v: { t1: [1, now - 60000] } }, { p: 1, d: 'd1', v: { t1: [2, now - 50000] } }] };
        let ws = await open();
        try {
            await proxy.connect();
            ws.send(JSON.stringify(chunk));
            await waitFor(() => daq.some(entry => entry.t1 && entry.t1.value === 2));
            await new Promise(resolve => { ws.once('close', resolve); ws.close(); });
            await new Promise(resolve => setTimeout(resolve, 50));
            // the gateway did not get the confirmation: it reconnects and sends the samples again, with a new one
            ws = await open();
            ws.send(JSON.stringify(Object.assign({}, chunk, { seq: 1, items: chunk.items.concat([{ p: 1, d: 'd1', v: { t1: [3, now - 40000] } }]) })));
            await waitFor(() => daq.some(entry => entry.t1 && entry.t1.value === 3));
            const values = daq.filter(entry => entry.t1).map(entry => entry.t1.value);
            assert.deepStrictEqual(values, [1, 2, 3]);
        } finally {
            ws.close();
        }
    });

    it('spec 019: after a main server restart, the samples of a chunk sent again that DAQ has already stored are dropped', async function () {
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub();               // a new hub: it remembers nothing of the samples received before
        const now = Date.now();
        const storedDaq = [{ dt: now - 60000, value: 1 }, { dt: now - 50000, value: 2 }];
        const events = new EventEmitter();
        const queries = [];
        const runtime = {
            gatewayHub: hub, settings: { role: 'server' }, logger: silentLogger(),
            daqStorage: {
                getNodeValues: async (tagId, from, to) => {
                    queries.push({ tagId, from, to });
                    return storedDaq.filter(row => row.dt >= from && row.dt <= to);
                }
            }
        };
        const data = projects[0].devices[0];
        const proxy = GatewayProxy.create(data, runtime.logger, events, null, runtime);
        proxy.load(data);
        const daq = [];
        proxy.bindAddDaq(changed => daq.push(JSON.parse(JSON.stringify(changed))));
        const WebSocket = require('ws');
        const ws = new WebSocket(`ws://127.0.0.1:${port}/fuxa/gateway`, { headers: { 'x-gateway-id': 'gw1', 'x-api-key': 'key-123' } });
        await new Promise(resolve => ws.once('message', resolve));      // config
        try {
            await proxy.connect();
            ws.send(JSON.stringify({ t: 'backfill', seq: 7, items: [
                { p: 1, d: 'd1', v: { t1: [1, now - 60000] } },
                { p: 1, d: 'd1', v: { t1: [2, now - 50000] } },
                { p: 1, d: 'd1', v: { t1: [3, now - 40000] } }] }));
            await waitFor(() => daq.some(entry => entry.t1 && entry.t1.value === 3));
            await new Promise(resolve => setTimeout(resolve, 30));
            assert.deepStrictEqual(daq.filter(entry => entry.t1).map(entry => entry.t1.value), [3]);
            assert.strictEqual(queries.length, 1, 'one DAQ lookup per tag for the chunk');
            assert.deepStrictEqual(queries[0], { tagId: 't1', from: now - 60000, to: now - 40000 });
        } finally {
            ws.close();
        }
    });

    it('spec 019: a backfill is saved when DAQ cannot be read', async function () {
        projects[0].devices[0].tags.t1.daq = { enabled: true, changed: true };
        await startHub();
        const now = Date.now();
        const runtime = {
            gatewayHub: hub, settings: { role: 'server' }, logger: silentLogger(),
            daqStorage: { getNodeValues: async () => { throw new Error('DAQ down'); } }
        };
        const data = projects[0].devices[0];
        const proxy = GatewayProxy.create(data, runtime.logger, new EventEmitter(), null, runtime);
        proxy.load(data);
        const daq = [];
        proxy.bindAddDaq(changed => daq.push(JSON.parse(JSON.stringify(changed))));
        const WebSocket = require('ws');
        const ws = new WebSocket(`ws://127.0.0.1:${port}/fuxa/gateway`, { headers: { 'x-gateway-id': 'gw1', 'x-api-key': 'key-123' } });
        await new Promise(resolve => ws.once('message', resolve));
        try {
            await proxy.connect();
            ws.send(JSON.stringify({ t: 'backfill', seq: 1, items: [{ p: 1, d: 'd1', v: { t1: [5, now - 30000] } }] }));
            await waitFor(() => daq.some(entry => entry.t1 && entry.t1.value === 5));
        } finally {
            ws.close();
        }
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

    /**
     * Scripted main server: accepts or refuses connections, sends the config (with or without
     * backfill confirmations), records the backfill chunks and confirms them on demand.
     */
    async function fakeServer(state) {
        const WebSocket = require('ws');
        const wss = new WebSocket.Server({ port: 0, host: '127.0.0.1' });
        await new Promise(resolve => wss.once('listening', resolve));
        wss.on('connection', ws => {
            if (!state.accept) {
                ws.close(4503, 'standby');
                return;
            }
            state.socket = ws;
            ws.on('message', data => {
                const message = JSON.parse(data.toString());
                if (message.t !== 'backfill') {
                    return;
                }
                state.backfills.push(message);
                if (state.confirm && message.seq !== undefined) {
                    ws.send(JSON.stringify({ t: 'backfill-ack', seq: message.seq }));
                }
            });
            const config = { t: 'config', rev: 'r1', projects: [{ id: 1, name: '', devices: [{ device: device('d1', 'gw1'), security: null }] }] };
            if (state.ack) {
                config.ack = true;
            }
            ws.send(JSON.stringify(config));
        });
        return wss;
    }

    function startAgentOn(wss, backfillFile) {
        Device = fakeDeviceModule();
        agentLogger = silentLogger();
        const url = `ws://127.0.0.1:${wss.address().port}/gateway`;
        agent = agentModule.create({
            settings: { workDir: os.tmpdir() },
            gateway: { id: 'gw1', apiKey: 'key-123', batchInterval: 20, reconnectMin: 50, reconnectMax: 100,
                rejectUnauthorized: true, cacheFile, backfillMax: 10000, backfillFile, url, urls: [url] },
            logger: agentLogger, plugins: {}, Device, version: 'test'
        });
        agent.start();
    }

    async function bufferOffline(state, backfillFile, value) {
        await waitFor(() => agent.isOnline() && Device.created.length === 1);
        state.accept = false;
        state.socket.close();
        await waitFor(() => !agent.isOnline());
        await Device.created[0].emitValues({ t1: value });
        await waitFor(() => fs.existsSync(backfillFile) && fs.readFileSync(backfillFile, 'utf8').includes(`[${value},`));
    }

    const hasSample = (message, value) => message.items.some(item => item.v.t1 && item.v.t1[0] === value);

    it('backfill samples stay on the gateway until the main server confirms them (at least once)', async function () {
        const backfillFile = cacheFile + '.backfill';
        const state = { accept: true, ack: true, confirm: false, backfills: [] };
        const wss = await fakeServer(state);
        try {
            startAgentOn(wss, backfillFile);
            await bufferOffline(state, backfillFile, 42);
            // reconnect: the chunk is sent with a seq but not confirmed, and the link drops again
            state.accept = true;
            await waitFor(() => state.backfills.some(m => hasSample(m, 42)));
            assert.ok(state.backfills[0].seq !== undefined, 'chunk carries a seq');
            state.accept = false;
            state.socket.close();
            await waitFor(() => !agent.isOnline());
            assert.ok(fs.readFileSync(backfillFile, 'utf8').includes('[42,'), 'unconfirmed sample kept on disk');
            // reconnect to a server that confirms: sent again, then deleted
            state.backfills = [];
            state.confirm = true;
            state.accept = true;
            await waitFor(() => state.backfills.some(m => hasSample(m, 42)));
            await waitFor(() => fs.readFileSync(backfillFile, 'utf8').trim() === '');
        } finally {
            await agent.stop();
            agent = null;
            await new Promise(resolve => wss.close(resolve));
        }
    });

    it('a main server without backfill confirmations still gets the samples once (older version)', async function () {
        const backfillFile = cacheFile + '.backfill';
        const state = { accept: true, ack: false, confirm: false, backfills: [] };
        const wss = await fakeServer(state);
        try {
            startAgentOn(wss, backfillFile);
            await bufferOffline(state, backfillFile, 43);
            state.accept = true;
            await waitFor(() => state.backfills.some(m => hasSample(m, 43)));
            assert.strictEqual(state.backfills[0].seq, undefined);
            await waitFor(() => fs.readFileSync(backfillFile, 'utf8').trim() === '');
        } finally {
            await agent.stop();
            agent = null;
            await new Promise(resolve => wss.close(resolve));
        }
    });

    it('the hub confirms a backfill chunk that carries a seq', async function () {
        await startHub();
        const WebSocket = require('ws');
        const ws = new WebSocket(`ws://127.0.0.1:${port}/fuxa/gateway`, { headers: { 'x-gateway-id': 'gw1', 'x-api-key': 'key-123' } });
        try {
            const config = JSON.parse((await new Promise(resolve => ws.once('message', resolve))).toString());
            assert.strictEqual(config.ack, true);
            const reply = new Promise(resolve => ws.once('message', resolve));
            ws.send(JSON.stringify({ t: 'backfill', seq: 7, items: [{ p: 1, d: 'd1', v: { t1: [1, Date.now() - 1000] } }] }));
            assert.deepStrictEqual(JSON.parse((await reply).toString()), { t: 'backfill-ack', seq: 7 });
        } finally {
            ws.close();
        }
    });
});
