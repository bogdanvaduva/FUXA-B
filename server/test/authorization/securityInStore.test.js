'use strict';

// docs/specs/006-security-in-project-store: the security settings go with the users

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const jwt = require('jsonwebtoken');

const securityStore = require('../../runtime/users/security-store');
const users = require('../../runtime/users');
const usrstorage = require('../../runtime/users/usrstorage');
const prjStoragePostgres = require('../../runtime/project/storage/postgres');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

function fakeStorage(stored, type = 'postgres') {
    const storage = {
        stored,
        writes: [],
        backend: () => type,
        getSecurity: async () => storage.stored,
        setSecurity: async (values) => { storage.writes.push(values); storage.stored = values; return true; }
    };
    return storage;
}

describe('Security settings stored with the users (spec 006)', () => {
    let expect;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    describe('security store (TASK-601)', () => {
        it('applies the settings of the store over the local ones (AC-1)', async () => {
            const settings = { secureEnabled: false, secretCode: 'local', tokenExpiresIn: '1h', apiRateLimitMax: 1000 };
            const storage = fakeStorage({ secureEnabled: true, secureOnlyEditor: true, secretCode: 'shared', tokenExpiresIn: '2h' });
            const result = await securityStore.sync(settings, storage);
            expect(result).to.deep.equal({ source: 'store', changed: true, signOut: true });
            expect(settings).to.include({ secureEnabled: true, secureOnlyEditor: true, secretCode: 'shared', tokenExpiresIn: '2h' });
            expect(settings.apiRateLimitMax).to.equal(1000);
            expect(storage.writes).to.have.length(0);
        });

        it('stores the server settings in a store that has none (AC-2)', async () => {
            const settings = { secureEnabled: true, secureOnlyEditor: true, tokenExpiresIn: '1h', nodeRedEnabled: true };
            const storage = fakeStorage(null);
            const result = await securityStore.sync(settings, storage);
            expect(result.source).to.equal('seeded');
            expect(storage.writes).to.have.length(1);
            expect(storage.writes[0]).to.include({ secureEnabled: true, secureOnlyEditor: true, tokenExpiresIn: '1h' });
            expect(storage.writes[0].secretCode).to.be.a('string').and.have.length.greaterThan(10);
            expect(storage.writes[0]).to.not.have.property('nodeRedEnabled');
            expect(settings.secretCode).to.equal(storage.writes[0].secretCode);
        });

        it('only a new duration changes the authentication without signing out', async () => {
            const settings = { secureEnabled: true, secretCode: 's', tokenExpiresIn: '1h' };
            const result = await securityStore.sync(settings, fakeStorage({ secureEnabled: true, secretCode: 's', tokenExpiresIn: '3h' }));
            expect(result).to.deep.equal({ source: 'store', changed: true, signOut: false });
            const same = await securityStore.sync(settings, fakeStorage({ secureEnabled: true, secretCode: 's', tokenExpiresIn: '3h' }));
            expect(same.changed).to.equal(false);
        });

        it('keeps the local settings with the SQLite users store (AC-8)', async () => {
            const settings = { secureEnabled: true, secretCode: 'local' };
            const storage = fakeStorage({ secureEnabled: false }, 'sqlite');
            expect(await securityStore.sync(settings, storage)).to.deep.equal({ source: 'local', changed: false, signOut: false });
            expect(await securityStore.save(settings, storage)).to.equal(false);
            expect(settings).to.include({ secureEnabled: true, secretCode: 'local' });

            const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-security-sqlite-'));
            try {
                const local = { workDir, secureEnabled: true, secretCode: 'local' };
                await users.init(local, { info() {}, warn() {}, error() {} });
                expect((await users.syncSecurity()).source).to.equal('local');
                expect(await users.saveSecurity()).to.equal(false);
                expect(await usrstorage.getSecurity()).to.equal(null);
                expect(local).to.include({ secureEnabled: true, secretCode: 'local' });
            } finally {
                usrstorage.close();
                // close() does not wait for SQLite to release the file (EBUSY on Windows): retry
                // asynchronously, a synchronous retry blocks the event loop the close needs
                await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
            }
        });

        it('saves only the security settings', async () => {
            const storage = fakeStorage(null);
            await securityStore.save({ secureEnabled: true, secretCode: 'x', smtp: { host: 'h' }, apiRateLimitMax: 5 }, storage);
            expect(storage.writes[0]).to.deep.equal({ secureEnabled: true, secretCode: 'x' });
        });

        it('notifies the other servers with a security change, not a project change', async () => {
            const queries = [];
            await prjStoragePostgres.notifySecurity({ query: async (text, params) => { queries.push({ text, params }); } }, 'site1');
            expect(queries).to.have.length(1);
            const payload = JSON.parse(queries[0].params[1]);
            expect(payload).to.include({ schema: 'site1', security: true });
            expect(payload.tables).to.deep.equal([]);
        });
    });

    describe('runtime (TASK-602)', () => {
        let fixture;
        let results;
        let reloads;
        let order;

        beforeEach(async () => {
            results = [];
            reloads = 0;
            order = [];
            fixture = await createLiveRuntime({
                users: {
                    syncSecurity: async () => {
                        order.push('syncSecurity');
                        await new Promise(resolve => setTimeout(resolve, 10));
                        order.push('synced');
                        return results.shift() || { source: 'store', changed: false, signOut: false };
                    }
                },
                api: { reloadAuth: () => { reloads++; } },
                events: (name) => order.push(name)
            });
            await new Promise(resolve => setImmediate(resolve));
        });

        afterEach(async () => {
            await fixture.close();
        });

        it('the security settings are synced at start before the users are ready (AC-1)', async () => {
            await new Promise(resolve => setTimeout(resolve, 30));
            expect(order.filter(name => ['syncSecurity', 'synced', 'init-users-ok'].includes(name))).to.deep.equal(['syncSecurity', 'synced', 'init-users-ok']);
        });

        it('a security change of another server applies without a restart (AC-3)', async () => {
            const viewer = await fixture.attached(token('admin', -1));
            const restartsBefore = fixture.called('project.load').length;
            results.push({ source: 'store', changed: true, signOut: false });
            fixture.env.externalChange({ security: true, tables: [], reconnected: false });
            await new Promise(resolve => setTimeout(resolve, 50));
            expect(reloads).to.equal(1);
            expect(fixture.called('project.load').length).to.equal(restartsBefore);
            await fixture.settle(viewer);
            expect(viewer.connected).to.equal(true);
        });

        it('a new secret from another server signs out the signed in users', async () => {
            const viewer = await fixture.attached(token('admin', -1));
            results.push({ source: 'store', changed: true, signOut: true });
            fixture.env.externalChange({ security: true, tables: [], reconnected: false });
            await fixture.waitFor(viewer, 'users-store-changed');
            expect(reloads).to.equal(1);
        });
    });

    describe('settings API (TASK-603)', () => {
        const apiIndex = require('../../api');
        const authJwt = require('../../api/jwt-helper');
        let dir;
        let server;
        let runtime;
        let calls;

        function request(method, urlPath, body, accessToken) {
            return new Promise((resolve, reject) => {
                const headers = { 'Content-Type': 'application/json' };
                if (accessToken) {
                    headers['x-access-token'] = accessToken;
                }
                const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path: urlPath, headers }, (res) => {
                    let text = '';
                    res.on('data', chunk => { text += chunk; });
                    res.on('end', () => resolve({ statusCode: res.statusCode, json: text ? JSON.parse(text) : null }));
                });
                req.on('error', reject);
                req.end(body ? JSON.stringify(body) : undefined);
            });
        }

        beforeEach(async () => {
            authJwt._resetUsersStore();
            calls = [];
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-security-api-'));
            runtime = {
                project: {},
                settings: {
                    secureEnabled: true, secretCode: 'shared-secret', tokenExpiresIn: '1h', logApiLevel: 'none',
                    apiRateLimitMax: 1000, userSettingsFile: path.join(dir, 'mysettings.json')
                },
                users: { getUserCache: (name) => (name === 'admin' ? { groups: -1, info: {} } : null), getUsers: () => Promise.resolve([]) },
                saveSecurity: async () => { calls.push(['saveSecurity', Object.assign({}, runtime.settings)]); return true; },
                signOutUsers: () => { calls.push(['signOutUsers']); return 1; },
                restart: () => { calls.push(['restart']); return Promise.resolve(true); },
                logger: { error() {}, info() {}, warn() {} }
            };
            await apiIndex.init(null, runtime);
            server = await new Promise(resolve => { const s = apiIndex.apiApp.listen(0, '127.0.0.1', () => resolve(s)); });
        });

        afterEach(async () => {
            await new Promise(resolve => server.close(resolve));
            fs.rmSync(dir, { recursive: true, force: true });
            authJwt._resetUsersStore();
        });

        it('a session signed by another server with the same secret is valid here (AC-5)', async () => {
            const fromServerA = jwt.sign({ id: 'admin', groups: -1 }, 'shared-secret', { expiresIn: '1h' });
            const response = await request('GET', '/api/settings', null, fromServerA);
            expect(response.statusCode).to.equal(200);
            expect(response.json).to.have.property('daqstoreStatus');   // admin answer
        });

        it('a new secret is stored with the users, signs out the users and refuses the old sessions (AC-4)', async () => {
            const old = jwt.sign({ id: 'admin', groups: -1 }, 'shared-secret', { expiresIn: '1h' });
            const response = await request('POST', '/api/settings', { secureEnabled: true, secretCode: 'new-secret', tokenExpiresIn: '1h' }, old);
            expect(response.statusCode).to.equal(200);
            expect(calls.map(call => call[0])).to.deep.equal(['saveSecurity', 'signOutUsers', 'restart']);
            expect(calls[0][1].secretCode).to.equal('new-secret');
            expect(() => authJwt.decode(old)).to.throw();
            const after = await request('GET', '/api/settings', null, old);
            expect(after.json).to.not.have.property('daqstoreStatus');  // a guest now
        });

        it('a change that keeps the secret signs out nobody', async () => {
            const old = jwt.sign({ id: 'admin', groups: -1 }, 'shared-secret', { expiresIn: '1h' });
            await request('POST', '/api/settings', { secureEnabled: true, tokenExpiresIn: '2h' }, old);
            expect(calls.map(call => call[0])).to.deep.equal(['saveSecurity', 'restart']);
        });

        it('the secret is never sent, the rate limits stay local (AC-6, AC-7)', async () => {
            const admin = jwt.sign({ id: 'admin', groups: -1 }, 'shared-secret', { expiresIn: '1h' });
            const response = await request('GET', '/api/settings', null, admin);
            expect(response.json).to.not.have.property('secretCode');
            expect(securityStore.SECURITY_KEYS).to.not.include('apiRateLimitMax');
            expect(securityStore.SECURITY_KEYS).to.not.include('authRateLimitMax');
            expect(securityStore.SECURITY_KEYS).to.not.include('oidc');
        });
    });
});

// the table and the round trip on a real PostgreSQL (FUXA_TEST_PG)
const PG_URL = process.env.FUXA_TEST_PG;
(PG_URL ? describe : describe.skip)('Security settings in the PostgreSQL users store (spec 006)', function () {
    this.timeout(20000);
    let expect;
    let settings;
    const schema = 'security_test_' + process.pid;

    before(async () => {
        expect = (await import('chai')).expect;
        const url = new URL(PG_URL);
        settings = { workDir: os.tmpdir(), secureEnabled: true, secretCode: 'seeded', storage: { type: 'postgres', postgres: {
            host: url.hostname, port: Number(url.port), database: url.pathname.substring(1),
            user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), schema
        } } };
        await users.init(settings, { info() {}, warn() {}, error() {} });
    });

    after(async () => {
        usrstorage.close();
        const { Client } = require('pg');
        const client = new Client({ connectionString: PG_URL });
        await client.connect();
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await client.end();
    });

    it('seeds the store, then applies its values', async () => {
        expect((await users.syncSecurity()).source).to.equal('seeded');
        expect(await usrstorage.getSecurity()).to.include({ secureEnabled: true, secretCode: 'seeded' });
        await usrstorage.setSecurity({ secureEnabled: true, secretCode: 'from-db', tokenExpiresIn: '4h' });
        const result = await users.syncSecurity();
        expect(result).to.include({ source: 'store', changed: true, signOut: true });
        expect(settings).to.include({ secretCode: 'from-db', tokenExpiresIn: '4h' });
    });
});
