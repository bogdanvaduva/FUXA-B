'use strict';

/**
 * docs/specs/005-daq-project-connection: POST /api/settings and GET /api/settings for the DAQ option
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const apiIndex = require('../../api');

function request(server, method, urlPath, body) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1', port: server.address().port, method, path: urlPath,
            headers: { 'Content-Type': 'application/json' }
        }, (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => {
                let json = null;
                try { json = text ? JSON.parse(text) : null; } catch (err) { json = null; }
                resolve({ statusCode: res.statusCode, json });
            });
        });
        req.on('error', reject);
        req.end(body ? JSON.stringify(body) : undefined);
    });
}

describe('DAQ project connection settings API (spec 005)', () => {
    let expect;
    let dir;
    let server;
    let runtime;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-daq-settings-'));
        runtime = {
            project: {},
            settings: {
                secureEnabled: false,
                logApiLevel: 'none',
                userSettingsFile: path.join(dir, 'mysettings.json'),
                storage: { type: 'postgres', postgres: { host: 'h', database: 'fuxa', schema: 'site1' } },
                daqstore: { type: 'SQlite' }
            },
            users: { getUserCache: () => null, getUsers: () => Promise.resolve([]) },
            restart: () => Promise.resolve(true),
            logger: { error() {}, info() {}, warn() {} }
        };
        await apiIndex.init(null, runtime);
        server = await new Promise(resolve => { const s = apiIndex.apiApp.listen(0, '127.0.0.1', () => resolve(s)); });
    });

    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function saved() {
        return JSON.parse(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'));
    }

    it('refuses a project table as the DAQ table', async () => {
        const response = await request(server, 'POST', '/api/settings', {
            daqstore: { type: 'postgresql', useProjectConnection: true, tableName: 'views' }
        });
        expect(response.statusCode).to.equal(400);
        expect(response.json.error).to.equal('invalid_table');
        expect(fs.existsSync(runtime.settings.userSettingsFile)).to.equal(false);
    });

    it('saves only the table name with the project connection', async () => {
        const response = await request(server, 'POST', '/api/settings', {
            daqstore: {
                type: 'postgresql', useProjectConnection: true, tableName: 'history',
                url: 'postgres://old:5432', database: 'old', schema: 'old', credentials: { username: 'u', password: 'p' }
            }
        });
        expect(response.statusCode).to.equal(200);
        const daqstore = saved().daqstore;
        expect(daqstore).to.include({ type: 'postgresql', useProjectConnection: true, tableName: 'history' });
        ['url', 'database', 'schema', 'credentials'].forEach(field => expect(daqstore, field).to.not.have.property(field));
    });

    it('keeps the own connection when the option is off', async () => {
        await request(server, 'POST', '/api/settings', {
            daqstore: { type: 'postgresql', tableName: 'views', url: 'postgres://daq:5432', database: 'daq', credentials: { username: 'u', password: 'p' } }
        });
        expect(saved().daqstore).to.include({ url: 'postgres://daq:5432', database: 'daq' });
    });

    it('tells the admin whether the project connection is used', async () => {
        runtime.settings.daqstore = { type: 'postgresql', useProjectConnection: true };
        let response = await request(server, 'GET', '/api/settings');
        expect(response.json.daqstoreStatus).to.deep.equal({ projectConnection: 'used' });
        runtime.settings.storage = { type: 'sqlite' };
        response = await request(server, 'GET', '/api/settings');
        expect(response.json.daqstoreStatus).to.deep.equal({ projectConnection: 'fallback-sqlite' });
        runtime.settings.daqstore = { type: 'SQlite' };
        response = await request(server, 'GET', '/api/settings');
        expect(response.json.daqstoreStatus).to.deep.equal({ projectConnection: 'off' });
    });
});
