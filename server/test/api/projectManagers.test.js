'use strict';

// spec 021 TASK-013: the alarms, scripts and scheduler REST APIs act on the project named in ?project
// (a project of runtimeProjects) and on the open project without it

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const projectManagers = require('../../api/project-managers');
const alarmsApi = require('../../api/alarms');
const scriptsApi = require('../../api/scripts');
const schedulerApi = require('../../api/scheduler');

function makeAlarms(tag, calls) {
    return {
        getAlarmsValues: () => [{ of: tag }],
        getAlarmsHistory: () => Promise.resolve([{ of: tag }]),
        setAlarmAck: (params) => { calls.push(`${tag}.ack:${params}`); return Promise.resolve(); },
        clearAlarms: () => { calls.push(`${tag}.clear`); return Promise.resolve(); },
        reset: () => calls.push(`${tag}.reset`)
    };
}

function makeScripts(tag, calls) {
    return {
        isAuthorised: () => true,
        runScript: (script) => { calls.push(`${tag}.run:${script.id}`); return Promise.resolve(tag); },
        sysFunctionExist: () => true,
        runSysFunction: (name) => { calls.push(`${tag}.sys:${name}`); return Promise.resolve(tag); }
    };
}

function makeScheduler(tag, calls) {
    return {
        storage: {
            getSchedulerData: (id) => Promise.resolve({ of: tag, id: id, schedules: {} }),
            setSchedulerData: (id) => { calls.push(`${tag}.set:${id}`); return Promise.resolve({ changes: 1 }); },
            deleteSchedulerData: (id) => { calls.push(`${tag}.delete:${id}`); return Promise.resolve({ changes: 1 }); }
        },
        service: {
            updateScheduler: (id) => calls.push(`${tag}.update:${id}`),
            removeScheduler: (id) => { calls.push(`${tag}.remove:${id}`); return Promise.resolve(); }
        }
    };
}

function makeRuntime(calls) {
    const openScheduler = makeScheduler('a', calls);
    const bScheduler = makeScheduler('b', calls);
    const projectB = {
        clientAccess: { scriptSystemFunctions: ['fnB'] },
        hmi: { views: [{ items: { s1: { id: 's1', property: {} } } }] }
    };
    const prtB = {
        id: 4,
        alarmsMgr: makeAlarms('b', calls),
        scriptsMgr: makeScripts('b', calls),
        scheduler: bScheduler.service,
        devices: {},
        context: { schedulerStorage: bScheduler.storage, project: { getProject: () => Promise.resolve(projectB) } }
    };
    return {
        settings: { secureEnabled: false },
        logger: { info() {}, warn() {}, error() {} },
        project: {
            getProject: () => Promise.resolve({ hmi: { views: [{ items: { s1: { id: 's1', property: {} } } }] } }),
            getClientAccess: () => ({ scriptSystemFunctions: ['fnA'] }),
            getProjectIdByName: (name) => Promise.resolve({ a: 3, b: 4, c: 5, d: 6 }[name]),
            getProjectPermission: (name) => Promise.resolve(name === 'd' ? { groups: 8 } : null)
        },
        live: { runningProject: () => ({ id: 3, name: 'a' }) },
        projectRuntimes: { findByName: (name) => (name === 'b' ? prtB : (name === 'd' ? Object.assign({}, prtB, { id: 6 }) : null)) },
        alarmsMgr: makeAlarms('a', calls),
        scriptsMgr: makeScripts('a', calls),
        schedulerService: openScheduler.service,
        schedulerStorage: openScheduler.storage
    };
}

function makeApp(runtime, groups) {
    const app = express();
    app.use(express.json());
    const secure = (req, res, next) => { req.userId = 'user'; req.userGroups = groups; req.isAuthenticated = true; next(); };
    for (const api of [alarmsApi, scriptsApi, schedulerApi]) {
        api.init(runtime, secure, (req) => req.userGroups);
        app.use(api.app());
    }
    return app;
}

function request(app, method, path, body) {
    return new Promise((resolve, reject) => {
        const server = app.listen(0, () => {
            const data = body ? JSON.stringify(body) : '';
            const req = http.request({
                method, port: server.address().port, path,
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
            }, (res) => {
                let text = '';
                res.setEncoding('utf8');
                res.on('data', chunk => { text += chunk; });
                res.on('end', () => server.close(() => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null })));
            });
            req.on('error', (err) => server.close(() => reject(err)));
            req.end(data);
        });
    });
}

describe('REST requests act on the project named in ?project (spec 021 TASK-013)', () => {
    let calls;
    let app;

    beforeEach(() => {
        calls = [];
        app = makeApp(makeRuntime(calls), -1);
    });

    it('alarms: ?project=b reads and acks the alarms of B, without it those of the open project', async () => {
        assert.deepEqual((await request(app, 'GET', '/api/alarms?project=b')).body, [{ of: 'b' }]);
        assert.deepEqual((await request(app, 'GET', '/api/alarmsHistory?project=b')).body, [{ of: 'b' }]);
        assert.deepEqual((await request(app, 'GET', '/api/alarms')).body, [{ of: 'a' }]);
        assert.deepEqual((await request(app, 'GET', '/api/alarms?project=a')).body, [{ of: 'a' }]);
        await request(app, 'POST', '/api/alarmack?project=b', { params: 'x' });
        await request(app, 'POST', '/api/alarmack', { params: 'y' });
        await request(app, 'POST', '/api/alarmsClear?project=b', { params: true });
        assert.deepEqual(calls, ['b.ack:x', 'a.ack:y', 'b.clear', 'b.reset']);
    });

    it('scripts: ?project=b runs the scripts and system functions of B', async () => {
        assert.deepEqual((await request(app, 'POST', '/api/runscript?project=b', { params: { script: { id: 's1' } } })).body, 'b');
        assert.deepEqual((await request(app, 'POST', '/api/runscript', { params: { script: { id: 's2' } } })).body, 'a');
        assert.deepEqual((await request(app, 'POST', '/api/runSysFunction?project=b', { params: { functionName: 'fnB' } })).body, 'b');
        assert.deepEqual(calls, ['b.run:s1', 'a.run:s2', 'b.sys:fnB']);
    });

    it('scripts: a system function is allowed by the Frontend Script Access of the named project', async () => {
        const operator = makeApp(makeRuntime(calls), 1);
        assert.equal((await request(operator, 'POST', '/api/runSysFunction?project=b', { params: { functionName: 'fnB' } })).status, 200);
        assert.equal((await request(operator, 'POST', '/api/runSysFunction?project=b', { params: { functionName: 'fnA' } })).status, 400);
        assert.equal((await request(operator, 'POST', '/api/runSysFunction', { params: { functionName: 'fnA' } })).status, 200);
        assert.deepEqual(calls, ['b.sys:fnB', 'a.sys:fnA']);
    });

    it('scheduler: ?project=b reads, saves and deletes the schedulers of B', async () => {
        assert.equal((await request(app, 'GET', '/api/scheduler?id=s1&project=b')).body.of, 'b');
        assert.equal((await request(app, 'GET', '/api/scheduler?id=s1')).body.of, 'a');
        const data = { schedules: {}, settings: { devices: [] } };
        assert.equal((await request(app, 'POST', '/api/scheduler?project=b', { id: 's1', data })).status, 200);
        assert.equal((await request(app, 'DELETE', '/api/scheduler?id=s1&project=b')).status, 200);
        assert.deepEqual(calls, ['b.set:s1', 'b.update:s1', 'b.remove:s1', 'b.delete:s1']);
    });

    it('answers 404 for an unknown project, 409 for one that does not run here, 403 without access', async () => {
        const unknown = await request(app, 'GET', '/api/alarms?project=x');
        assert.equal(unknown.status, 404);
        assert.equal(unknown.body.error, 'project_not_found');
        const notRunning = await request(app, 'GET', '/api/alarms?project=c');
        assert.equal(notRunning.status, 409);
        assert.equal(notRunning.body.error, 'project_not_running');
        const operator = makeApp(makeRuntime(calls), 4);
        const forbidden = await request(operator, 'GET', '/api/alarms?project=d');
        assert.equal(forbidden.status, 403);
        assert.equal(forbidden.body.error, 'project_forbidden');
        assert.equal((await request(makeApp(makeRuntime(calls), 8), 'GET', '/api/alarms?project=d')).status, 200);
    });

    it('managersOf: a runtime without live or projectRuntimes serves the open project', async () => {
        const runtime = makeRuntime(calls);
        delete runtime.live;
        delete runtime.projectRuntimes;
        const managers = await projectManagers.managersOf(runtime, undefined, -1);
        assert.equal(managers.open, true);
        assert.equal(managers.alarmsMgr, runtime.alarmsMgr);
    });
});
