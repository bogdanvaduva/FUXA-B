'use strict';

// The project storage switched to another database brings the users of that database:
// the users signed in before (users of the previous store) must sign in again.

const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');

const authJwt = require('../../api/jwt-helper');
const users = require('../../runtime/users');
const usrstorage = require('../../runtime/users/usrstorage');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

const logger = { info() {}, warn() {}, error() {} };

describe('Security - users store switched with the project storage', () => {
    let expect;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    describe('tokens', () => {
        const SECRET = 'users-store-switch-secret';

        beforeEach(() => {
            authJwt._resetUsersStore();
            authJwt.init(true, SECRET, 60);
        });

        after(() => {
            authJwt._resetUsersStore();
        });

        function request(value) {
            return new Promise(resolve => {
                const req = { headers: { 'x-access-token': value } };
                authJwt.verifyToken(req, {}, () => resolve(req));
            });
        }

        it('a token of the previous users store is not valid', async () => {
            authJwt.setUsersStore('store-local');
            const local = jwt.sign(authJwt.withStore({ id: 'admin', groups: -1 }), SECRET);
            expect(authJwt.decode(local).id).to.equal('admin');

            expect(authJwt.setUsersStore('store-remote')).to.equal(true);
            expect(() => authJwt.decode(local)).to.throw('token of another users store');
            const req = await request(local);
            expect(req.isAuthenticated).to.equal(false);
            expect(req.userId).to.equal('guest');
            await authJwt.verifyAndDecode(local).then(() => { throw new Error('accepted'); }, () => {});

            const remote = jwt.sign(authJwt.withStore({ id: 'admin', groups: 255 }), SECRET);
            expect(authJwt.decode(remote).groups).to.equal(255);
            expect((await request(remote)).isAuthenticated).to.equal(true);
        });

        it('a token without the claim issued before the switch is not valid, the guest token is', () => {
            authJwt.setUsersStore('store-local');
            const issued = Math.floor(Date.now() / 1000) - 30;
            const legacy = jwt.sign({ id: 'admin', groups: -1, iat: issued }, SECRET);
            expect(authJwt.decode(legacy).id).to.equal('admin');
            authJwt.setUsersStore('store-remote');
            expect(() => authJwt.decode(legacy)).to.throw('token of another users store');
            expect(authJwt.decode(authJwt.getGuestToken()).id).to.equal('guest');
        });

        it('the same users store again changes nothing', () => {
            expect(authJwt.setUsersStore('store-local')).to.equal(false);
            const local = jwt.sign(authJwt.withStore({ id: 'admin', groups: -1 }), SECRET);
            expect(authJwt.setUsersStore('store-local')).to.equal(false);
            expect(authJwt.decode(local).id).to.equal('admin');
        });
    });

    describe('users cache', () => {
        const dirs = [];

        afterEach(() => {
            usrstorage.close();
            dirs.splice(0).forEach(dir => fs.rmSync(dir, { recursive: true, force: true }));
        });

        it('reload keeps only the users of the new store', async () => {
            const settings = { workDir: fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-users-a-')) };
            dirs.push(settings.workDir);
            await users.init(settings, logger);
            await users.setUsers({ username: 'local-only', fullname: 'Local', password: 'x', groups: 255, info: '{}' });
            expect(users.getUserCache('local-only')).to.deep.include({ groups: 255 });

            usrstorage.close();
            settings.workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-users-b-'));
            dirs.push(settings.workDir);
            await users.reload();
            expect(users.getUserCache('local-only')).to.equal(undefined);
            expect(await users.getUsers({ username: 'admin' })).to.have.length(1);
        });

        it('the store key follows the database and the schema', () => {
            const pg = (extra) => ({ workDir: '/w', storage: { type: 'postgres', postgres: Object.assign({ host: 'h', database: 'fuxa', schema: 'fuxa' }, extra) } });
            expect(usrstorage.storeKey(pg())).to.equal(usrstorage.storeKey(pg({ password: 'other' })));
            expect(usrstorage.storeKey(pg())).to.not.equal(usrstorage.storeKey(pg({ schema: 'site2' })));
            expect(usrstorage.storeKey(pg())).to.not.equal(usrstorage.storeKey(pg({ host: 'h2' })));
            expect(usrstorage.storeKey({ workDir: '/w', storage: { type: 'sqlite' } })).to.not.equal(usrstorage.storeKey(pg()));
            expect(usrstorage.storeKey(pg())).to.not.contain('h');
        });
    });

    describe('runtime restart', () => {
        let fixture;
        let key;
        let current;

        beforeEach(async () => {
            key = 'store-local';
            current = null;
            fixture = await createLiveRuntime({
                users: { storeKey: () => key },
                authJwt: {
                    setUsersStore: (value) => {
                        const changed = current !== null && value !== current;
                        current = value;
                        return changed;
                    }
                }
            });
            await new Promise(resolve => setImmediate(resolve));
        });

        afterEach(async () => {
            await fixture.close();
        });

        it('the signed in clients of the previous users store are told and disconnected, the guests stay', async () => {
            const admin = await fixture.attached(token('admin', -1));
            const guest = await fixture.attached(null);
            const before = fixture.called('users.reload').length;

            key = 'store-remote';
            await fixture.runtime.restart(true);

            expect(fixture.called('users.reload').length).to.equal(before + 1);
            await fixture.waitFor(admin, 'users-store-changed');
            await fixture.waitFor(guest, 'users-store-changed');
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('admin not disconnected')), 3000);
                admin.once('disconnect', () => { clearTimeout(timer); resolve(); });
            });
            await fixture.settle(guest);
            expect(guest.connected).to.equal(true);
        });

        it('a restart on the same users store signs out nobody', async () => {
            const admin = await fixture.attached(token('admin', -1));
            const before = fixture.called('users.reload').length;
            await fixture.runtime.restart(true);
            await fixture.settle(admin);
            expect(fixture.called('users.reload').length).to.equal(before);
            expect(fixture.receivedOf(admin, 'users-store-changed')).to.have.length(0);
            expect(admin.connected).to.equal(true);
        });
    });
});
