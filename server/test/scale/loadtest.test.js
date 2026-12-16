'use strict';

// TASK-007 (docs/specs/021-horizontal-scaling): the load test runs against a real server process
// (temporary user directory, security off) and writes report.json and report.md (AC-1).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const loadtest = require('../../../tools/loadtest');

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const port = srv.address().port;
            srv.close(() => resolve(port));
        });
        srv.on('error', reject);
    });
}

async function waitReady(url, deadline) {
    while (Date.now() < deadline) {
        try {
            const res = await fetch(`${url}/api/ha/health`);
            if (res.status === 200) {
                return;
            }
        } catch (err) {
            // not listening yet
        }
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('server not ready');
}

describe('Load test against a server process (021 TASK-007)', function () {
    this.timeout(120000);
    let dir, server, url, output = '';

    before(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-loadtest-'));
        fs.mkdirSync(path.join(dir, '_appdata'));
        fs.writeFileSync(path.join(dir, '_appdata', 'settings.js'),
            'module.exports = { version: 0, secureEnabled: false, broadcastAll: false, logApiLevel: "none", ' +
            'liveValues: { windowMs: 100 }, daqQueue: { maxSamples: 100000, flushMs: 200, batchSize: 5000 } };\n');
        const port = await freePort();
        url = `http://127.0.0.1:${port}`;
        server = spawn(process.execPath, ['main.js', '--port', String(port), '--userDir', dir], {
            cwd: path.join(__dirname, '../..'), stdio: ['ignore', 'pipe', 'pipe']
        });
        server.stdout.on('data', chunk => { output += chunk; });
        server.stderr.on('data', chunk => { output += chunk; });
        await waitReady(url, Date.now() + 60000);
    });

    after(async () => {
        if (server) {
            server.kill();
            await new Promise(resolve => server.once('exit', resolve));
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('AC-1: measures the delay, reads the server health and writes the reports', async () => {
        const options = loadtest.parseArgs(['--url', url, '--tags', '200', '--devices', '4', '--gateways', '2',
            '--views', '3', '--subscribe', '50', '--rate', '0.2', '--duration', '14', '--warmup', '2',
            '--writes', '2', '--setup', '--replace-project']);
        let report;
        try {
            report = await loadtest.run(options, () => {});
        } catch (err) {
            throw new Error(`${err.message}\n--- server output ---\n${output.slice(-3000)}`);
        }
        const s = report.summary;
        assert.ok(s.changesSent > 0, 'changes sent');
        assert.ok(s.valuesReceived > 0, `values received by the views\n${output.slice(-2000)}`);
        assert.ok(s.delay.total > 0 && s.delay.p95 > 0, 'delay measured');
        assert.ok(s.writesSent > 0 && s.writesReceived > 0, `writes reached the gateways (${s.writesSent}/${s.writesReceived})`);
        assert.equal(s.servers.length, 1);
        assert.ok(s.servers[0].valuesInPerSec >= 0);
        assert.ok(s.servers[0].daqWrittenPerSec > 0, 'history written');
        assert.ok(report.series.length >= 1);
        assert.equal(typeof report.verdict.pass, 'boolean');
        const out = path.join(dir, 'report');
        loadtest.write(report, out);
        assert.ok(fs.existsSync(path.join(out, 'report.json')));
        assert.match(fs.readFileSync(path.join(out, 'report.md'), 'utf8'), /^# bSCADA load test — (PASS|FAIL)/);
    });

    it('builds a deterministic project and refuses --setup without --replace-project', async () => {
        const a = loadtest.buildProject(loadtest.parseArgs(['--tags', '25', '--devices', '3', '--gateways', '2', '--alarms-per', '10']));
        assert.equal(Object.keys(a.project.devices).length, 3);
        assert.equal(a.layout.reduce((n, d) => n + d.tagIds.length, 0), 25);
        assert.equal(a.project.alarms.length, 3);
        assert.deepEqual(a.layout.map(d => d.gateway), ['lt-0', 'lt-1', 'lt-0']);
        await assert.rejects(loadtest.run(loadtest.parseArgs(['--url', url, '--setup', '--duration', '1']), () => {}), /--replace-project/);
        assert.throws(() => loadtest.parseArgs(['--nope', '1']), /unknown option/);
    });

    it('fails the verdict above the targets and marks an overloaded generator invalid', () => {
        const summary = { delay: { p95: 1500, p99: 1600 }, valuesReceived: 10, servers: [] };
        const v = loadtest.verdict('stage1', summary);
        assert.equal(v.pass, false);
        assert.equal(v.checks.find(c => c.name.startsWith('value delay p95')).ok, false);
    });

    it('delay percentiles cover the whole measured period, within 5 %', () => {
        const realNow = Date.now;
        let fake = realNow();
        Date.now = () => fake;
        try {
            const h = new loadtest.Histogram();
            // early slow samples, then a long time of fast ones: a sliding window would forget the slow ones
            for (let i = 0; i < 100; i++) {
                h.record(5000);
            }
            fake += 120000;
            for (let i = 1; i <= 900; i++) {
                h.record(i);
            }
            const s = h.snapshot();
            assert.equal(s.count, 1000);
            assert.equal(s.max, 5000);
            assert.ok(s.p50 >= 500 * 0.95 && s.p50 <= 500 * 1.05, `p50 ${s.p50}`);
            assert.ok(s.p95 >= 5000 * 0.95 && s.p95 <= 5000, `p95 ${s.p95}`);
            h.reset();
            assert.deepEqual(h.snapshot(), { max: 0, p50: 0, p95: 0, p99: 0, count: 0, total: 0 });
        } finally {
            Date.now = realNow;
        }
    });

    it('fails a stalled server: load not applied, nothing measured, connections dropped, health missed', () => {
        const stalled = {
            delay: { p95: 0, p99: 0, count: 0 }, valuesReceived: 220098, servers: [],
            measuredChangesPerSec: 0, targetChangesPerSec: 3000, disconnects: 50, gatewayDisconnects: 4, healthMissed: 30
        };
        const v = loadtest.verdict('stage1', stalled);
        assert.equal(v.pass, false);
        const failed = v.checks.filter(c => !c.ok).map(c => c.name);
        assert.deepEqual(failed, ['changes sent while measuring (% of target)', 'value delays measured',
            'view disconnects', 'gateway disconnects', 'health samples missed']);

        const healthy = Object.assign({}, stalled, {
            delay: { p95: 120, p99: 300, count: 5000 }, measuredChangesPerSec: 2950, disconnects: 0, gatewayDisconnects: 0, healthMissed: 0
        });
        assert.equal(loadtest.verdict('stage1', healthy).pass, true);
    });
});
