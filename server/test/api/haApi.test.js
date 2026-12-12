'use strict';

// TASK-004 (docs/specs/004-high-availability): GET /api/ha/health and /api/ha/status

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const haApi = require('../../api/ha');

function get(server, route, permission) {
    return new Promise((resolve, reject) => {
        http.get({
            host: '127.0.0.1', port: server.address().port, path: route,
            headers: permission === undefined ? {} : { 'x-permission': JSON.stringify(permission) }
        }, response => {
            let body = '';
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => resolve({ statusCode: response.statusCode, body: body ? JSON.parse(body) : null }));
        }).on('error', reject);
    });
}

describe('High availability API (004 TASK-004)', () => {
    let server, role, authCalls;
    const STATUS = { enabled: true, node: 'a', role: 'active', projectId: 1, owner: 'a', expiresAt: 'x' };

    beforeEach(async () => {
        role = 'active';
        authCalls = 0;
        const runtime = { ha: { role: () => role, status: () => Object.assign({}, STATUS, { role }) }, logger: { error() {} } };
        haApi.init(runtime, (req, res, next) => { authCalls++; next(); }, req => JSON.parse(req.headers['x-permission'] || '0'));
        const app = express();
        app.use(haApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
    });

    it('AC-8: health is 200 on the active server and 503 on a standby, without authentication', async () => {
        assert.deepEqual(await get(server, '/api/ha/health'), { statusCode: 200, body: { role: 'active' } });
        role = 'standby';
        assert.deepEqual(await get(server, '/api/ha/health'), { statusCode: 503, body: { role: 'standby' } });
        assert.equal(authCalls, 0);
    });

    it('gives the status to an admin only', async () => {
        const admin = await get(server, '/api/ha/status', -1);
        assert.equal(admin.statusCode, 200);
        assert.deepEqual(admin.body, STATUS);
        const user = await get(server, '/api/ha/status', 4);
        assert.equal(user.statusCode, 401);
    });
});
