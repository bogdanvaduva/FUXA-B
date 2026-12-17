'use strict';

// spec 028 TASK-004: POST /api/daq/repeater/rows (rows of a Repeater line for a Chart or Graph) and the line Test
// with report: true

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const daqApi = require('../../api/daq');
const projectsApi = require('../../api/projects');
const daqStorage = require('../../runtime/storage/daqstorage');

const ENDLESS = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) AS n FROM c';

function project() {
    return {
        version: '1.00',
        hmi: { layout: { start: 'v1' }, views: [{ id: 'v1', name: 'Main', items: {} }] },
        devices: {
            d1: { id: 'd1', name: 'P-101', type: 'ModbusTCP', property: {}, tags: { t1: { id: 't1', name: 'flow' } } },
            d2: { id: 'd2', name: 'P-102', type: 'ModbusTCP', property: {}, tags: {} }
        },
        repeaters: []
    };
}

describe('Report rows API (spec 028)', function () {
    this.timeout(20000);
    let server, source, line, lines, layout, checkGroups, settings, errors, requests, sourceBody;

    beforeEach(async function () {
        errors = [];
        requests = [];
        sourceBody = JSON.stringify({ data: [{ day: '2026-12-01', m3: 5 }, { day: '2026-12-02', m3: 7 }] });
        source = http.createServer((req, res) => {
            requests.push(req.url);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(sourceBody);
        });
        await new Promise(resolve => source.listen(0, '127.0.0.1', resolve));
        line = { id: 'l1', name: 'Flow', type: 'db', daq: daqStorage.PROJECT_DB_ID, sql: 'SELECT 1 AS one' };
        lines = [line, {
            id: 'u1', name: 'Url', type: 'url', url_server: true, url_data_type: 'json', url_data_path: 'data',
            url: `http://127.0.0.1:${source.address().port}/flow.json?from=@from_ms&to=@to_ms&d=@device`
        }, { id: 'b1', type: 'url', url: 'https://example.com/x.json' }];
        layout = null;
        settings = { secureEnabled: true };
        const runtime = {
            settings,
            project: {
                getRepeaters: () => [{ id: 'r1', lines }],
                getLayout: () => layout,
                getProject: async () => project()
            },
            daqStorage,
            checkPermission: (permission, ctx) => ({
                show: true,
                enabled: ctx.permissionRoles?.enabled?.length
                    ? ctx.permissionRoles.enabled.some(role => permission?.info?.roles?.includes(role))
                    : (!ctx.permission || (ctx.permission & permission) !== 0)
            }),
            devices: { getDevicesValues: () => ({}) },
            scriptsMgr: { isAuthorised: () => true },
            logger: { error(message) { errors.push(message); } }
        };
        checkGroups = () => 1;
        projectsApi.init(runtime, (req, res, next) => next(), () => 1);
        daqApi.init(runtime, (req, res, next) => { req.userId = 'operator'; next(); }, (req) => checkGroups(req));
        const app = express();
        app.use(express.json());
        app.use(daqApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async function () {
        await new Promise(resolve => server.close(resolve));
        source.closeAllConnections && source.closeAllConnections();
        await new Promise(resolve => source.close(resolve));
    });

    function post(path, body) {
        return new Promise((resolve, reject) => {
            const data = JSON.stringify(body);
            const req = http.request(`http://127.0.0.1:${server.address().port}${path}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
            }, res => {
                let text = '';
                res.on('data', c => text += c);
                res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
            });
            req.on('error', reject);
            req.end(data);
        });
    }
    const rows = (body) => post('/api/daq/repeater/rows', body);

    it('runs the saved SQL with the period and the item fields as bound values', async function () {
        line.sql = 'SELECT @from_ms AS f, @to_ms AS t, @device AS d, @missing AS m';
        const res = await rows({ repeater: 'r1', line: 'l1', from: 1000, to: 2000, item: { '@device': 'P-101' } });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { rows: [{ f: 1000, t: 2000, d: 'P-101', m: null }], count: 1, cut: false });
    });

    it('the item value selects the rows of that item (one report view, many items)', async function () {
        line.sql = 'SELECT name FROM devices WHERE @device IS NULL OR name = @device ORDER BY name';
        assert.deepEqual((await rows({ repeater: 'r1', line: 'l1', item: { '@device': 'P-102' } })).body.rows, [{ name: 'P-102' }]);
        assert.deepEqual((await rows({ repeater: 'r1', line: 'l1' })).body.rows.map(r => r.name), ['P-101', 'P-102']);
    });

    it('an injection value is only a value; SQL or a URL in the body is ignored', async function () {
        line.sql = 'SELECT name FROM devices WHERE name = @device';
        const res = await rows({ repeater: 'r1', line: 'l1', item: { device: "x' OR '1'='1" }, sql: 'SELECT 42 AS hacked', url: 'http://evil' });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.rows, []);
        line.sql = 'SELECT count(*) AS n FROM devices';
        assert.deepEqual((await rows({ repeater: 'r1', line: 'l1' })).body.rows, [{ n: 2 }]);
    });

    it('a line permission excludes the user with 403 and no rows', async function () {
        line.permission = 2;
        line.sql = 'SELECT name FROM devices';
        const res = await rows({ repeater: 'r1', line: 'l1' });
        assert.equal(res.status, 403);
        assert.equal(res.body.rows, undefined);
        checkGroups = () => 2;
        assert.equal((await rows({ repeater: 'r1', line: 'l1' })).status, 200);
    });

    it('cuts the rows at reportMaxRows and says so', async function () {
        settings.reportMaxRows = 100;
        line.sql = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 150) SELECT x FROM c ORDER BY x DESC;';
        const res = await rows({ repeater: 'r1', line: 'l1' });
        assert.equal(res.body.cut, true);
        assert.equal(res.body.count, 100);
        assert.equal(res.body.rows[0].x, 150);
        line.sql = 'SELECT 1 AS x';
        assert.equal((await rows({ repeater: 'r1', line: 'l1' })).body.cut, false);
    });

    it('stops a query after reportTimeoutSec with 504', async function () {
        settings.reportTimeoutSec = 1;
        line.sql = ENDLESS;
        const started = Date.now();
        const res = await rows({ repeater: 'r1', line: 'l1' });
        assert.equal(res.status, 504);
        assert.equal(res.body.error, 'timeout');
        assert.ok(Date.now() - started < 8000);
    });

    it('a SQL error answers 400 and is logged with the line name', async function () {
        line.sql = 'SELECT FROM nowhere';
        const res = await rows({ repeater: 'r1', line: 'l1' });
        assert.equal(res.status, 400);
        assert.equal(res.body.error, 'query_error');
        assert.ok(errors.some(e => e.includes("'Flow'")), errors.join('\n'));
    });

    it('unknown lines and URL lines loaded by the browser answer 404', async function () {
        assert.equal((await rows({ repeater: 'r1', line: 'nope' })).status, 404);
        assert.equal((await rows({ repeater: 'rx' })).status, 404);
        assert.equal((await rows({ repeater: 'r1', line: 'b1' })).status, 404);
    });

    it('the line of the layout navigation keeps only the rows the user may open', async function () {
        layout = { navigation: { repeaterData: 'r1', repeaterLine: 'l1' } };
        line.sql = "SELECT 'a' AS id, NULL AS permission UNION ALL SELECT 'b', 2";
        assert.deepEqual((await rows({ repeater: 'r1', line: 'l1' })).body.rows.map(r => r.id), ['a']);
    });

    it('a URL line loaded by the server gets the values in its address', async function () {
        const res = await rows({ repeater: 'r1', line: 'u1', from: 5, to: 6, item: { '@device': 'a b' } });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.rows.map(r => r.m3), [5, 7]);
        assert.deepEqual(requests, ['/flow.json?from=5&to=6&d=a%20b']);
    });

    it('the line Test with report lists the parameters, without it answers as before', async function () {
        checkGroups = () => -1;   // admin
        const sql = 'SELECT @from_ms AS f, @device AS d';
        const report = await post('/api/daq/sql/test', { daq: daqStorage.PROJECT_DB_ID, sql, report: true });
        assert.equal(report.status, 200);
        assert.deepEqual(report.body.params, ['from_ms', 'device']);
        assert.equal(report.body.rows[0].d, null);
        assert.ok(report.body.rows[0].f > Date.now() - 25 * 3600 * 1000);
        const plain = await post('/api/daq/sql/test', { daq: daqStorage.PROJECT_DB_ID, sql: 'SELECT 1 AS one' });
        assert.deepEqual(plain.body, { count: 1, rows: [{ one: 1 }] });
    });
});
