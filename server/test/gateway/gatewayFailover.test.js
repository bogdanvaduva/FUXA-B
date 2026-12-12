'use strict';

// TASK-003 (docs/specs/004-high-availability): a standby server refuses gateways (4503), the gateway
// fails over between the URLs of the group

const assert = require('assert');
const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');

const hubModule = require('../../runtime/gateway/hub');
const agentModule = require('../../gateway/agent');
const gatewaySettings = require('../../gateway/settings');

const API_KEY = 'key-ha';
const quiet = () => {
    const logs = [];
    const log = level => msg => logs.push(`${level} ${msg}`);
    return { logs, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
};

async function waitFor(check, timeout = 4000) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > timeout) {
            throw new Error('timeout waiting for condition');
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
}

describe('Gateway failover (004 TASK-003)', function () {
    let hubs, agent, cacheFile;

    async function startHub(state) {
        const server = http.createServer();
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const hub = hubModule.create();
        const logger = quiet();
        hub.init({
            logger,
            settings: { secureEnabled: true },
            apiKeys: { getApiKeys: async () => [{ id: 'k', key: API_KEY, enabled: true }] }
        }, {
            server, basePath: '',
            configSource: async () => ({ projects: [] }),
            activeProjectSource: async () => 1,
            accepts: () => state.active
        });
        const entry = { server, hub, logger, state, url: `http://127.0.0.1:${server.address().port}` };
        hubs.push(entry);
        return entry;
    }

    function startAgent(urls) {
        const gw = {
            id: 'gw-ha', apiKey: API_KEY, batchInterval: 20, reconnectMin: 30, reconnectMax: 200,
            rejectUnauthorized: true, cacheFile
        };
        gw.urls = urls.map(gatewaySettings.serverUrl);
        gw.url = gw.urls[0];
        agent = agentModule.create({ settings: { workDir: os.tmpdir() }, gateway: gw, logger: quiet(), plugins: {}, Device: { create: () => null }, version: 'test' });
        agent.start();
        return agent;
    }

    beforeEach(() => {
        hubs = [];
        cacheFile = path.join(os.tmpdir(), `fuxa-gw-ha-${process.pid}-${Date.now()}.json`);
    });

    afterEach(async () => {
        if (agent) {
            await agent.stop();
            agent = null;
        }
        for (const entry of hubs) {
            entry.hub.close();
            await new Promise(resolve => entry.server.close(resolve));
        }
        fs.rmSync(cacheFile, { force: true });
    });

    it('AC-6, AC-7: a standby server refuses the gateway, which connects to the active one', async () => {
        const standby = await startHub({ active: false });
        const active = await startHub({ active: true });
        startAgent([standby.url, active.url]);
        await waitFor(() => active.hub.isConnected('gw-ha'));
        assert.strictEqual(standby.hub.isConnected('gw-ha'), false);
        assert.ok(standby.logger.logs.some(line => line.includes("gateway 'gw-ha' refused") && line.includes('standby')));
    });

    it('moves to the other server when the active one becomes standby', async () => {
        const a = await startHub({ active: true });
        const b = await startHub({ active: false });
        startAgent([a.url, b.url]);
        await waitFor(() => a.hub.isConnected('gw-ha'));
        // failover: a loses the lease, b gets it
        a.state.active = false;
        b.state.active = true;
        a.hub.closeAll('standby');
        await waitFor(() => b.hub.isConnected('gw-ha'));
        assert.strictEqual(a.hub.isConnected('gw-ha'), false);
    });

    it('moves on when a server cannot be reached', async () => {
        const active = await startHub({ active: true });
        startAgent(['http://127.0.0.1:9', active.url]);
        await waitFor(() => active.hub.isConnected('gw-ha'));
    });

    it('reads a list of servers from the settings', () => {
        const saved = process.env.FUXA_GATEWAY_SERVER;
        try {
            delete process.env.FUXA_GATEWAY_SERVER;
            const list = gatewaySettings.resolve({ workDir: os.tmpdir(), gateway: { id: 'g', server: ['http://a:1881', 'https://b/fuxa'] } });
            assert.deepStrictEqual(list.urls, ['ws://a:1881/gateway', 'wss://b/fuxa/gateway']);
            assert.strictEqual(list.url, 'ws://a:1881/gateway');
            process.env.FUXA_GATEWAY_SERVER = 'http://a:1881, http://b:1881';
            const env = gatewaySettings.resolve({ workDir: os.tmpdir(), gateway: { id: 'g' } });
            assert.deepStrictEqual(env.urls, ['ws://a:1881/gateway', 'ws://b:1881/gateway']);
            const one = gatewaySettings.resolve({ workDir: os.tmpdir(), gateway: { id: 'g', server: 'http://a:1881' } });
            assert.ok(one.urls.length >= 1);
        } finally {
            if (saved === undefined) {
                delete process.env.FUXA_GATEWAY_SERVER;
            } else {
                process.env.FUXA_GATEWAY_SERVER = saved;
            }
        }
    });
});
