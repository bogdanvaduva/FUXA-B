'use strict';

/**
 * The DAQ/reports SQL node 'FUXA App DB' (@app): the alarms/chronicle tables now come
 * from the project storage (spec 007), not from a local alarms.fuxap.db file.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const alarmstorage = require('../../runtime/alarms/alarmstorage');
const daqstorage = require('../../runtime/storage/daqstorage');

function runSql(db, sql) {
    return new Promise((resolve, reject) => {
        db.run(sql, err => err ? reject(err) : resolve());
    });
}

describe('FUXA App DB SQL node (spec 007)', () => {
    let expect;
    let workDir;
    let storage;

    function makeLogger() {
        return { info: () => {}, warn: () => {}, error: () => {} };
    }

    before(async () => {
        expect = (await import('chai')).expect;
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-appdb-'));
        await alarmstorage.init({ workDir }, makeLogger());
        await alarmstorage.setAlarms([{
            getId: () => 'temp^~^high',
            type: 'high', status: 'NA', ontime: 1710000000000, offtime: 0, acktime: 0,
            userack: '', value: 42, toremove: false,
            subproperty: { group: 'boiler', text: 'Hot' }
        }]);
        // an attached notifications file, as before
        const db = new sqlite3.Database(path.join(workDir, 'notifications.fuxap.db'));
        await runSql(db, 'CREATE TABLE foo (x TEXT)');
        await runSql(db, "INSERT INTO foo (x) VALUES ('n1')");
        await new Promise(resolve => db.close(resolve));

        const runtime = {
            project: { getDevices: () => ({ dev1: { id: 'dev1', name: 'PLC', type: 'ModbusTCP', tags: { t1: {} } } }) },
            devices: { getDevicesStatus: () => ({}), getDevicesValues: () => ({}) }
        };
        storage = daqstorage.create();
        storage.init({ workDir }, makeLogger(), runtime);
    });

    after(async () => {
        await alarmstorage.close();
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    });

    it('serves alarms and chronicle from the project storage without any alarms.fuxap.db file', async () => {
        expect(fs.existsSync(path.join(workDir, 'alarms.fuxap.db'))).to.equal(false);
        const state = await storage.querySql('@app', 'SELECT nametype, status FROM alarms');
        expect(state).to.deep.equal([{ nametype: 'temp^~^high', status: 'NA' }]);
        const history = await storage.querySql('@app', 'SELECT Sn, text, grp, value FROM chronicle');
        expect(history).to.have.length(1);
        expect(history[0]).to.include({ text: 'Hot', grp: 'boiler', value: '42' });
        expect(history[0].Sn).to.be.a('number');
    });

    it('still attaches notifications and fills the devices temp table', async () => {
        expect(await storage.querySql('@app', 'SELECT x FROM notifications.foo')).to.deep.equal([{ x: 'n1' }]);
        const devices = await storage.querySql('@app', 'SELECT id, name FROM devices ORDER BY id');
        expect(devices).to.deep.equal([{ id: 'dev1', name: 'PLC' }]);
    });

    it('reads the alarm history only for a query that names the chronicle table', async () => {
        const prjstorage = require('../../runtime/project/prjstorage');
        const original = prjstorage.getAlarmHistory;
        let reads = 0;
        prjstorage.getAlarmHistory = function () { reads++; return original.apply(this, arguments); };
        try {
            await storage.querySql('@app', 'SELECT id FROM devices');
            await storage.querySql('@app', 'SELECT nametype FROM alarms');
            expect(reads).to.equal(0);
            expect(await storage.querySql('@app', 'SELECT COUNT(*) AS n FROM Chronicle')).to.deep.equal([{ n: 1 }]);
            expect(reads).to.equal(1);
        } finally {
            prjstorage.getAlarmHistory = original;
        }
    });

    it('is read-only', async () => {
        let rejected = false;
        await storage.querySql('@app', "UPDATE alarms SET status = 'X'").catch(() => { rejected = true; });
        expect(rejected).to.equal(true);
        expect((await alarmstorage.getAlarms())[0].status).to.equal('NA');
    });
});
