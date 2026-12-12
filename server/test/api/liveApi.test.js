'use strict';

// TASK-006 (docs/specs/001-project-live-updates): GET /api/live/connections

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const authJwt = require('../../api/jwt-helper');
const liveApi = require('../../api/live');

const COUNT = { running: { id: 3, name: 'a' }, projects: [{ id: 3, name: 'a', connections: 3 }], unattached: 1, total: 4 };

const RUNTIMES = [{ id: 4, name: 'b', state: 'running', devices: 2, error: null }];

function get(server, permission, route = '/api/live/connections') {
    return new Promise((resolve, reject) => {
        http.get({
            host: '127.0.0.1', port: server.address().port, path: route,
            headers: permission === undefined ? {} : { 'x-permission': JSON.stringify(permission) }
        }, response => {
            let body = '';
            response.setEncoding('utf8');
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => resolve({ statusCode: response.statusCode, body: body ? JSON.parse(body) : null }));
        }).on('error', reject);
    });
}

describe('live connections API', () => {
    let server;
    let secure;

    beforeEach(async () => {
        secure = true;
        const runtime = {
            live: { countByProject: () => COUNT, runningProject: () => ({ id: 3, name: 'a' }) },
            projectRuntimes: { list: () => RUNTIMES },
            logger: { error() {} }
        };
        // like api/index.js verifyGroups: the token permission, or an admin group with security off
        const checkGroups = (req) => secure ? JSON.parse(req.headers['x-permission']) : authJwt.adminGroups[0];
        liveApi.init(runtime, (req, res, next) => next(), checkGroups);
        const app = express();
        app.use(liveApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
    });

    it('returns the connections per project to an admin', async () => {
        const response = await get(server, -1);
        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.body, COUNT);
    });

    it('refuses a non-admin with 401 unauthorized_error', async () => {
        const response = await get(server, 4);
        assert.equal(response.statusCode, 401);
        assert.equal(response.body.error, 'unauthorized_error');
    });

    it('returns the connections with security off', async () => {
        secure = false;
        const response = await get(server);
        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.body, COUNT);
    });

    // 002 TASK-006: GET /api/runtimes
    it('returns the open project and the project runtimes to an admin', async () => {
        const response = await get(server, -1, '/api/runtimes');
        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.body, { open: { id: 3, name: 'a' }, projects: RUNTIMES });
    });

    it('refuses the project runtimes to a non-admin with 401', async () => {
        const response = await get(server, 4, '/api/runtimes');
        assert.equal(response.statusCode, 401);
        assert.equal(response.body.error, 'unauthorized_error');
    });
});
