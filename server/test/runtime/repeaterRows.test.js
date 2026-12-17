'use strict';

// spec 029 TASK-001: the rows of a Repeater line without a request (runtime/project/repeater-rows.js, ADR-001)

const assert = require('node:assert/strict');
const http = require('node:http');
const repeaterRows = require('../../runtime/project/repeater-rows');
const projectsApi = require('../../api/projects');

function daqStub(answer, calls, dialect) {
    return {
        PROJECT_DB_ID: '__project_db__',
        PROJECT_PG_ID: '__project_pg__',
        sqlDialect: () => dialect || 'sqlite',
        querySql: async (daq, sql, options) => {
            calls.push({ daq, sql, options });
            return typeof answer === 'function' ? answer() : answer;
        },
        queryTables: async (tables, sql, options) => {
            calls.push({ tables, sql, options });
            return typeof answer === 'function' ? answer() : answer;
        }
    };
}

describe('Repeater rows loader (spec 029)', function () {

    it('limits: settings in range, else the defaults', function () {
        assert.deepEqual(repeaterRows.limits({ reportMaxRows: 500, reportTimeoutSec: 3 }), { maxRows: 500, timeoutMs: 3000 });
        assert.deepEqual(repeaterRows.limits({ reportMaxRows: 5, reportTimeoutSec: 999 }), { maxRows: 10000, timeoutMs: 15000 });
        assert.deepEqual(repeaterRows.limits(undefined), { maxRows: 10000, timeoutMs: 15000 });
    });

    it('findLine and kindOf', function () {
        const db = { id: 'l1', type: 'db', daq: 'd', sql: 'SELECT 1' };
        const url = { id: 'u1', type: 'url', url_server: true, url: 'http://x/y.json' };
        const repeaters = [{ id: 'r1', lines: [db, url] }];
        assert.equal(repeaterRows.findLine(repeaters, 'r1', 'u1').line, url);
        assert.equal(repeaterRows.findLine(repeaters, 'r1').line, db);
        assert.equal(repeaterRows.findLine(repeaters, 'r1', 'nope').line, null);
        assert.equal(repeaterRows.findLine(repeaters, 'r9', 'l1').repeater, null);
        assert.equal(repeaterRows.kindOf(db), 'db');
        assert.equal(repeaterRows.kindOf(url), 'url');
        assert.equal(repeaterRows.kindOf({ type: 'url', url: 'http://x' }), null);
        assert.equal(repeaterRows.kindOf(null), null);
    });

    it('binds the period and item values, wraps with the row cap and passes the time limit', async function () {
        const calls = [];
        const runtime = { settings: { reportMaxRows: 100, reportTimeoutSec: 2 }, daqStorage: daqStub([{ a: 1 }], calls) };
        const line = { type: 'db', daq: 'dev1', sql: 'SELECT * FROM data WHERE dt >= @from_ms AND dt < @to_ms AND site = @site' };
        const result = await repeaterRows.load(runtime, line, { from: 1000, to: 2000, item: { site: 'S1' } });
        assert.deepEqual(result, { rows: [{ a: 1 }], cut: false });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].daq, 'dev1');
        assert.match(calls[0].sql, /dt >= \?1 AND dt < \?2 AND site = \?3/);
        assert.match(calls[0].sql, /LIMIT 101$/);
        assert.deepEqual(calls[0].options, { params: [1000, 2000, 'S1'], timeoutMs: 2000 });
    });

    it('cuts at the row cap', async function () {
        const rows = Array.from({ length: 101 }, (_, i) => ({ i }));
        const runtime = { settings: { reportMaxRows: 100 }, daqStorage: daqStub(rows, []) };
        const result = await repeaterRows.load(runtime, { type: 'db', daq: 'd', sql: 'SELECT 1' }, { from: 0, to: 1 });
        assert.equal(result.cut, true);
        assert.equal(result.rows.length, 100);
    });

    it('rejects with timeout, query_error and not_found', async function () {
        const timeout = Object.assign(new Error('stopped'), { code: 'timeout' });
        const line = { type: 'db', daq: 'd', sql: 'SELECT 1' };
        await assert.rejects(repeaterRows.load({ daqStorage: daqStub(() => { throw timeout; }, []) }, line, {}),
            err => err.code === 'timeout' && err.message === 'stopped');
        await assert.rejects(repeaterRows.load({ daqStorage: daqStub(() => { throw new Error('no such table'); }, []) }, line, {}),
            err => err.code === 'query_error' && err.message === 'no such table');
        await assert.rejects(repeaterRows.load({ daqStorage: daqStub([], []) }, { type: 'url', url: 'http://x' }, {}),
            err => err.code === 'not_found');
    });

    it('loads a URL line with the period substituted, load_error on a failure', async function () {
        const requests = [];
        let status = 200;
        const server = http.createServer((req, res) => {
            requests.push(req.url);
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ data: [{ t: 1, v: 2 }] }));
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        try {
            const line = { type: 'url', url_server: true, url_data_type: 'json', url_data_path: 'data',
                url: `http://127.0.0.1:${server.address().port}/x.json?from=@from_ms&to=@to_ms` };
            const result = await repeaterRows.load({ daqStorage: daqStub([], []) }, line, { from: 10, to: 20 });
            assert.deepEqual(result, { rows: [{ t: 1, v: 2 }], cut: false });
            assert.equal(requests[0], '/x.json?from=10&to=20');
            status = 500;
            await assert.rejects(repeaterRows.load({ daqStorage: daqStub([], []) }, line, { from: 10, to: 20 }),
                err => err.code === 'load_error');
        } finally {
            server.closeAllConnections && server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
    });

    it('serverProject: a FUXA Project DB line reads the project without credentials', async function () {
        const calls = [];
        const project = {
            hmi: { views: [] },
            devices: { d1: { id: 'd1', name: 'PLC', type: 'ModbusTCP', property: { address: '10.0.0.1', password: 'secret' }, tags: {} } }
        };
        const runtime = {
            settings: {},
            daqStorage: daqStub([{ name: 'PLC' }], calls),
            devices: { getDevicesValues: () => ({}) },
            project: { getProject: async (userId, permission) => { assert.equal(permission, -1); return project; } },
            checkPermission: () => ({ show: true, enabled: true }),
            scriptsMgr: { isAuthorised: () => true },
            logger: { error() {} }
        };
        projectsApi.init(runtime, (req, res, next) => next(), () => -1);
        const line = { type: 'db', daq: '__project_db__', sql: 'SELECT name FROM devices' };
        const result = await repeaterRows.load(runtime, line, { from: 0, to: 1 }, { getProject: repeaterRows.serverProject(runtime) });
        assert.deepEqual(result.rows, [{ name: 'PLC' }]);
        assert.ok(calls[0].tables, 'tables of the project');
        assert.equal(JSON.stringify(calls[0].tables).includes('secret'), false, 'credentials removed');
        assert.equal(project.devices.d1.property.password, 'secret', 'the project itself is not changed');
    });
});
