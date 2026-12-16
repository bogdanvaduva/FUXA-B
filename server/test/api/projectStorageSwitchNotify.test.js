/**
 * POST /api/project-storage/switch tells the clients of the running project to reload it:
 * after a switch the project often keeps its id, so 'project-access' alone does not reload them.
 * Runs without a database: prjstorage is stubbed.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { expect } = require('chai');

const PRJSTORAGE = require.resolve('../../runtime/project/prjstorage');
const API = require.resolve('../../api/project-storage');

describe('API /api/project-storage/switch notifies the clients', () => {
    let server, runtime, emitted, switchError, savedPrjstorage, workDir;

    function post(route, body) {
        return new Promise((resolve, reject) => {
            const req = http.request({ host: '127.0.0.1', port: server.address().port, method: 'POST', path: route, headers: { 'Content-Type': 'application/json' } }, res => {
                let data = '';
                res.on('data', c => { data += c; });
                res.on('end', () => resolve({ status: res.statusCode, json: data ? JSON.parse(data) : null }));
            });
            req.on('error', reject);
            req.end(JSON.stringify(body));
        });
    }

    async function start(live) {
        runtime = {
            settings: { storage: { type: 'sqlite' }, userSettingsFile: path.join(workDir, 'mysettings.json') },
            logger: { info() {}, error() {}, warn() {} },
            project: {},
            restart: async () => true,
            live: live
        };
        delete require.cache[API];
        const api = require('../../api/project-storage');
        api.init(runtime, (req, res, next) => next(), () => -1);
        const app = express();
        app.use(express.json());
        app.use(api.app());
        server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    }

    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-switch-notify-'));
        emitted = [];
        switchError = null;
        savedPrjstorage = require.cache[PRJSTORAGE];
        require.cache[PRJSTORAGE] = {
            id: PRJSTORAGE, filename: PRJSTORAGE, loaded: true,
            exports: {
                switchTo: async (settings) => {
                    if (switchError) {
                        throw switchError;
                    }
                    return { from: { type: 'sqlite' }, to: { type: settings.storage.type }, rows: 3, used: false };
                }
            }
        };
    });

    afterEach(async () => {
        if (server) {
            await new Promise(resolve => server.close(resolve));
            server = null;
        }
        if (savedPrjstorage) {
            require.cache[PRJSTORAGE] = savedPrjstorage;
        } else {
            delete require.cache[PRJSTORAGE];
        }
        delete require.cache[API];
        fs.rmSync(workDir, { recursive: true, force: true });
    });

    const live = () => ({
        runningProject: () => ({ id: 1, name: 'main' }),
        emitToRunning: (name, data) => emitted.push({ name, data })
    });

    it('sends project-changed with storage: true after the switch', async () => {
        await start(live());
        const res = await post('/api/project-storage/switch', { type: 'postgres', postgres: { host: 'db' } });
        expect(res.status).to.equal(200);
        expect(emitted).to.deep.equal([{ name: 'project-changed', data: { project: { id: 1, name: 'main' }, storage: true } }]);
    });

    it('sends nothing when the switch fails', async () => {
        await start(live());
        switchError = new Error('no connection');
        const res = await post('/api/project-storage/switch', { type: 'postgres', postgres: { host: 'db' } });
        expect(res.status).to.equal(400);
        expect(emitted).to.deep.equal([]);
    });

    it('switches also without a live channel', async () => {
        await start(undefined);
        const res = await post('/api/project-storage/switch', { type: 'postgres', postgres: { host: 'db' } });
        expect(res.status).to.equal(200);
    });
});
