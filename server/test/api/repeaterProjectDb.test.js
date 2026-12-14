'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const daqApi = require('../../api/daq');
const projectsApi = require('../../api/projects');
const daqStorage = require('../../runtime/storage/daqstorage');
const projectTables = require('../../runtime/project/project-tables');

function project() {
    return {
        version: '1.00',
        hmi: { layout: { start: 'v1' }, views: [{ id: 'v1', name: 'Main', items: {} }, { id: 'v2', name: 'Plant', items: {} }] },
        devices: {
            d1: { id: 'd1', name: 'PLC 1', type: 'ModbusTCP', property: { address: '10.0.0.1', password: 'device-pass' }, tags: { t1: { id: 't1', name: 'temp' } } },
            d2: { id: 'd2', name: 'Broker', type: 'MQTTclient', property: { address: 'mqtt://b?token=abc', options: { username: 'u', password: 'mqtt-pass' } }, tags: {} }
        },
        server: { id: '0', name: 'FUXA Server', type: 'FuxaServer', tags: {} },
        alarms: [{ name: 'High', property: { variableId: 't1' } }],
        scripts: [{ id: 's1', name: 'ServerJob', mode: 'SERVER', code: 'secret-code()' }, { id: 's2', name: 'Ui', mode: 'CLIENT', code: 'ui()' }],
        notifications: [{ id: 'n1', name: 'Mail', receiver: 'boss@example.com', options: { webhookToken: 'hook-secret' } }],
        mapsLocations: [{ id: 'l1', name: 'Site A', lat: 1, lng: 2 }],
        ar: { enabled: true, markers: [{ id: 'm1', name: 'Marker' }] },
        repeaters: [{ id: 'r1', name: 'Devices', lines: [] }]
    };
}

describe('Project tables', function () {
    it('maps the project to the storage tables, without devicesSecurity', function () {
        const tables = projectTables.toTables(project());
        assert.equal(tables.devicesSecurity, undefined);
        assert.deepEqual(tables.views.map(r => r.id), ['v1', 'v2']);
        assert.deepEqual(tables.views.map(r => r.name), ['Main', 'Plant']);
        assert.deepEqual(tables.devices.map(r => r.id), ['d1', 'd2', 'server']);
        assert.deepEqual(tables.alarms.map(r => r.id), ['High']);
        assert.deepEqual(tables.locations.map(r => r.id), ['l1']);
        assert.deepEqual(tables.arMarkers.map(r => r.id), ['m1']);
        assert.deepEqual(tables.general.map(r => r.id).sort(), ['ar', 'layout', 'repeaters', 'version']);
        assert.equal(tables.general.find(r => r.id === 'ar').value.markers, undefined);
    });

    it('has the item properties as columns and the tags of the devices', function () {
        const tables = projectTables.toTables(project());
        const d1 = tables.devices.find(r => r.id === 'd1');
        assert.equal(d1.name, 'PLC 1');
        assert.equal(d1.type, 'ModbusTCP');
        assert.deepEqual(tables.tags, [{ id: 't1', name: 'temp', value: { id: 't1', name: 'temp' }, deviceId: 'd1', deviceName: 'PLC 1',
            tagValue: null, timestamp: null, tag: { id: 't1', name: 'temp', value: null, timestamp: null } }]);
    });

    it('has the current tag values (tags.tagValue, tags.tag, devices.tagList)', function () {
        const tables = projectTables.toTables(project(), { d1: { t1: { id: 't1', value: 21.5, timestamp: 1000 } } });
        const t1 = tables.tags.find(r => r.id === 't1');
        assert.equal(t1.tagValue, 21.5);
        assert.deepEqual(t1.tag, { id: 't1', name: 'temp', value: 21.5, timestamp: 1000 });
        assert.deepEqual(tables.devices.find(r => r.id === 'd1').tagList,
            { temp: { id: 't1', name: 'temp', label: null, type: null, address: null, value: 21.5, timestamp: 1000 } });
    });
});

describe('daqstorage.queryTables', function () {
    const tables = { views: [{ id: 'v1', name: 'Main', value: { name: 'Main' } }], devices: [{ id: 'd1', name: 'PLC 1', value: { name: 'PLC 1' }, enabled: true, tags: { t1: {} } }] };

    it('runs SQL with the JSON functions and parses JSON values', async function () {
        const rows = await daqStorage.queryTables(tables, "SELECT id, json_extract(value, '$.name') AS title, value FROM views");
        assert.deepEqual(rows, [{ id: 'v1', title: 'Main', value: { name: 'Main' } }]);
    });

    it('has a column for each row property, booleans as 1/0 and objects as JSON', async function () {
        const rows = await daqStorage.queryTables(tables, 'SELECT d.id, d.name, d.tags FROM devices d WHERE d.enabled = 1');
        assert.deepEqual(rows, [{ id: 'd1', name: 'PLC 1', tags: { t1: {} } }]);
    });

    it('is read only and cannot attach other databases', async function () {
        await assert.rejects(daqStorage.queryTables(tables, "INSERT INTO views VALUES ('x', 'y', 'z')"), /readonly|read-only|query_only/i);
        await assert.rejects(daqStorage.queryTables(tables, "ATTACH DATABASE 'project.fuxap.db' AS p"), /too many attached|attach/i);
    });

    it('lists the FUXA Project DB of the selected project storage', function () {
        // init opens the current values database: run it in a child process that exits
        const nodeIds = (storage) => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-repeater-'));
            const script = `
                const daq = require(${JSON.stringify(require.resolve('../../runtime/storage/daqstorage'))});
                const logger = { info() {}, warn() {}, error() {} };
                daq.init({ workDir: ${JSON.stringify(dir)}, dbDir: ${JSON.stringify(dir)}, storage: ${JSON.stringify(storage)} },
                    logger, { project: { getDevices: () => ({}) } });
                process.stdout.write(JSON.stringify(daq.getSqlNodes().map(n => n.id)));
                process.exit(0);`;
            const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20000 });
            fs.rmSync(dir, { recursive: true, force: true });
            return JSON.parse(result.stdout);
        };
        let ids = nodeIds({ type: 'sqlite' });
        assert.ok(ids.includes('@project'));
        assert.ok(!ids.includes('@project-pg'));
        ids = nodeIds({ type: 'postgres', postgres: {} });
        assert.ok(ids.includes('@project-pg'));
        assert.ok(!ids.includes('@project'));
    });
});

describe('Repeater FUXA Project DB API', function () {
    let server;
    let line;
    let getProjectArgs;
    let checkGroups;
    let layout;

    beforeEach(async function () {
        getProjectArgs = null;
        layout = null;
        line = { id: 'l1', type: 'db', daq: '@project', sql: '' };
        const runtime = {
            settings: { secureEnabled: true },
            project: {
                getRepeaters: () => [{ id: 'r1', lines: [line] }],
                getLayout: () => layout,
                getProject: async (userId, permission) => {
                    getProjectArgs = [userId, permission];
                    return project();
                }
            },
            daqStorage: daqStorage,
            // groups bitmask and roles 'enabled' list, like runtime.checkPermission
            checkPermission: (permission, ctx) => ({
                show: true,
                enabled: ctx.permissionRoles?.enabled?.length
                    ? ctx.permissionRoles.enabled.some(role => permission?.info?.roles?.includes(role))
                    : (!ctx.permission || (ctx.permission & permission) !== 0)
            }),
            devices: { getDevicesValues: () => ({ d1: { t1: { id: 't1', value: 42, timestamp: 5 } } }) },
            scriptsMgr: { isAuthorised: () => true },
            logger: { error() {} }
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
    });

    function query(sql) {
        line.sql = sql;
        return new Promise((resolve, reject) => {
            http.get(`http://127.0.0.1:${server.address().port}/api/daq/sql/repeater?repeater=r1&line=l1`, res => {
                let body = '';
                res.on('data', c => body += c);
                res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
            }).on('error', reject);
        });
    }

    it('queries the project of the requester', async function () {
        const res = await query('SELECT id, name AS title FROM views ORDER BY id');
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, [{ id: 'v1', title: 'Main' }, { id: 'v2', title: 'Plant' }]);
        assert.deepEqual(getProjectArgs, ['operator', 1]);
    });

    it('spec 014: a line permission denies users without the group and allows with it', async function () {
        line.permission = 2;
        checkGroups = () => 1;
        let res = await query('SELECT id FROM views');
        assert.equal(res.status, 403);
        checkGroups = () => 2;
        res = await query('SELECT id FROM views');
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, [{ id: 'v1' }, { id: 'v2' }]);
    });

    it('spec 014: a line permissionRoles enabled list gates by role', async function () {
        line.permissionRoles = { show: [], enabled: ['operator'] };
        checkGroups = () => ({ info: { roles: ['viewer'] } });
        let res = await query('SELECT id FROM views');
        assert.equal(res.status, 403);
        checkGroups = () => ({ info: { roles: ['operator'] } });
        res = await query('SELECT id FROM views');
        assert.equal(res.status, 200);
    });

    it('spec 015: the line of the layout navigation answers only the rows the requester may open', async function () {
        const sql = "SELECT 'a' AS id, NULL AS permission UNION ALL SELECT 'b', 2 UNION ALL SELECT 'c', NULL";
        checkGroups = () => 1;
        // not the navigation line: every row
        let res = await query(sql);
        assert.deepEqual(res.body.map(r => r.id), ['a', 'b', 'c']);
        layout = { navigation: { repeaterData: 'r1', repeaterLine: 'l1' } };
        res = await query(sql);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map(r => r.id), ['a', 'c']);
        checkGroups = () => 2;
        res = await query(sql);
        assert.deepEqual(res.body.map(r => r.id), ['a', 'b', 'c']);
    });

    it('returns the current tag values', async function () {
        const res = await query("SELECT t.name, t.tagValue, t.tag, json_extract(d.tagList, '$.temp.value') AS fromList FROM tags t JOIN devices d ON d.id = t.deviceId");
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, [{ name: 'temp', tagValue: 42, tag: { id: 't1', name: 'temp', value: 42, timestamp: 5 }, fromList: 42 }]);
    });

    it('never returns credentials', async function () {
        const res = await query('SELECT * FROM devices');
        const scripts = await query('SELECT * FROM scripts');
        const notifications = await query('SELECT * FROM notifications');
        const tags = await query('SELECT * FROM tags');
        assert.equal(res.status, 200);
        const text = JSON.stringify([res.body, scripts.body, notifications.body, tags.body]);
        for (const secret of ['device-pass', 'mqtt-pass', 'secret-code', 'boss@example.com', 'hook-secret', 'token=abc']) {
            assert.ok(!text.includes(secret), `${secret} must not be returned`);
        }
        assert.ok(text.includes('ui()'), 'client script code stays');
        assert.ok(text.includes('10.0.0.1'), 'device address stays');
    });

    function post(body) {
        return new Promise((resolve, reject) => {
            const data = JSON.stringify(body);
            const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/daq/sql/test', method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => {
                let text = '';
                res.on('data', c => text += c);
                res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
            });
            req.on('error', reject);
            req.end(data);
        });
    }

    it('tests a query not saved yet (admin) with the rows and the SQL error', async function () {
        checkGroups = () => -1;
        let res = await post({ daq: '@project', sql: "SELECT d.id, (SELECT group_concat(t.name) FROM tags t WHERE t.deviceId = d.id) AS tags FROM devices d WHERE d.id LIKE 'd%' ORDER BY d.id" });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { count: 2, rows: [{ id: 'd1', tags: 'temp' }, { id: 'd2', tags: null }] });
        res = await post({ daq: '@project', sql: 'SELECT d.tagCount FROM devices d' });
        assert.equal(res.status, 400);
        assert.match(res.body.message, /no such column: d.tagCount/);
    });

    it('refuses the query test to a non admin', async function () {
        checkGroups = () => 0;
        const res = await post({ daq: '@project', sql: 'SELECT 1' });
        assert.equal(res.status, 401);
    });

    it('has no devicesSecurity table', async function () {
        const res = await query('SELECT * FROM devicesSecurity');
        assert.equal(res.status, 400);
        assert.match(res.body.message, /no such table/);
    });
});
