'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const alarmstorage = require('../../runtime/alarms/alarmstorage');
const prjstorage = require('../../runtime/project/prjstorage');

function runSql(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) {
                reject(err);
            } else {
                resolve(this);
            }
        });
    });
}

function closeDb(db) {
    return new Promise((resolve, reject) => {
        db.close(err => err ? reject(err) : resolve());
    });
}

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

describe('Alarm legacy copy (alarms.fuxap.db)', () => {
    let expect;
    let workDir;
    let errors;

    function makeLogger() {
        return {
            info: () => {},
            warn: () => {},
            error: (msg) => errors.push(String(msg))
        };
    }

    async function writeLegacy(stateRows, chronicleRows) {
        const file = path.join(workDir, 'alarms.fuxap.db');
        const db = new sqlite3.Database(file);
        await runSql(db, 'CREATE TABLE alarms (nametype TEXT PRIMARY KEY, type TEXT, status TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER)');
        await runSql(db, 'CREATE TABLE chronicle (Sn INTEGER, nametype TEXT, type TEXT, status TEXT, text TEXT, grp TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, userack TEXT, value TEXT, PRIMARY KEY(Sn AUTOINCREMENT))');
        for (const row of stateRows) {
            await runSql(db, 'INSERT INTO alarms (nametype, type, status, ontime, offtime, acktime) VALUES (?, ?, ?, ?, ?, ?)',
                [row.nametype, row.type, row.status, row.ontime, row.offtime, row.acktime]);
        }
        for (const row of chronicleRows) {
            await runSql(db, 'INSERT INTO chronicle (Sn, nametype, type, status, text, grp, ontime, offtime, acktime, userack, value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [row.sn, row.nametype, row.type, row.status, row.text, row.grp, row.ontime, row.offtime, row.acktime, row.userack, row.value]);
        }
        await closeDb(db);
        return file;
    }

    const legacyState = [{ nametype: 'legacy^~^high', type: 'high', status: 'NA', ontime: 1710000000500, offtime: 0, acktime: 0 }];
    const legacyChronicle = [{
        sn: 3, nametype: 'legacy^~^high', type: 'high', status: 'NA', text: 'Legacy alarm', grp: 'boiler',
        ontime: 1710000000500, offtime: 1710000001500, acktime: 0, userack: '', value: '88'
    }];

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-alarm-legacy-'));
        errors = [];
    });

    afterEach(async () => {
        await alarmstorage.close();
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
        workDir = null;
    });

    it('copies state and history once on first init and leaves the legacy file unchanged', async () => {
        const file = await writeLegacy(legacyState, legacyChronicle);
        const before = sha256(file);

        await alarmstorage.init({ workDir }, makeLogger());

        expect(sha256(file)).to.equal(before);
        expect(fs.existsSync(file + '-wal')).to.equal(false);
        const state = await alarmstorage.getAlarms();
        expect(state).to.have.length(1);
        expect(state[0]).to.include({ nametype: 'legacy^~^high', status: 'NA', ontime: 1710000000500 });
        const history = await alarmstorage.getAlarmsHistory(0, Number.MAX_SAFE_INTEGER);
        expect(history).to.have.length(1);
        expect(history[0]).to.include({ sn: 3, nametype: 'legacy^~^high', text: 'Legacy alarm', grp: 'boiler', value: '88' });
        expect(await prjstorage.getAlarmMarker()).to.be.a('string');
    });

    it('a restart after a storage switch does not close the project store under the runtime', async () => {
        const settings = { workDir, storage: { type: 'sqlite' } };
        await alarmstorage.init(settings, makeLogger());
        // a switch or a rename replaces settings.storage, then the runtime restarts the alarms
        settings.storage = { type: 'sqlite', project: '' };
        const realClose = prjstorage.close;
        let closed = 0;
        prjstorage.close = () => { closed++; return realClose(); };
        try {
            await alarmstorage.init(settings, makeLogger());
        } finally {
            prjstorage.close = realClose;
        }
        expect(closed).to.equal(0);
        expect(await alarmstorage.getAlarms()).to.deep.equal([]);
    });

    it('does not copy again after the history is cleared (AC-5)', async () => {
        await writeLegacy(legacyState, legacyChronicle);
        await alarmstorage.init({ workDir }, makeLogger());
        await alarmstorage.clearAlarms(true);

        await alarmstorage.close();
        await alarmstorage.init({ workDir }, makeLogger());

        expect(await alarmstorage.getAlarms()).to.deep.equal([]);
        expect(await alarmstorage.getAlarmsHistory(0, Number.MAX_SAFE_INTEGER)).to.deep.equal([]);
    });

    it('a corrupt legacy file logs, starts empty without a marker, and the next init copies after it is fixed', async () => {
        const file = path.join(workDir, 'alarms.fuxap.db');
        fs.writeFileSync(file, 'this is not a sqlite database');

        await alarmstorage.init({ workDir }, makeLogger());

        expect(errors.some(msg => msg.includes('alarmsstorage.failed-to-copy-legacy'))).to.equal(true);
        expect(await alarmstorage.getAlarms()).to.deep.equal([]);
        expect(await prjstorage.getAlarmMarker()).to.equal(null);

        fs.unlinkSync(file);
        await writeLegacy(legacyState, legacyChronicle);
        await alarmstorage.close();
        await alarmstorage.init({ workDir }, makeLogger());

        expect(await prjstorage.getAlarmMarker()).to.be.a('string');
        expect((await alarmstorage.getAlarmsHistory(0, Number.MAX_SAFE_INTEGER)).map(row => row.nametype))
            .to.deep.equal(['legacy^~^high']);
    });

    it('a legacy file appearing after a no-file upgrade is not copied', async () => {
        await alarmstorage.init({ workDir }, makeLogger());
        expect(await prjstorage.getAlarmMarker()).to.be.a('string');

        await alarmstorage.close();
        await writeLegacy(legacyState, legacyChronicle);
        await alarmstorage.init({ workDir }, makeLogger());

        expect(await alarmstorage.getAlarms()).to.deep.equal([]);
        expect(await alarmstorage.getAlarmsHistory(0, Number.MAX_SAFE_INTEGER)).to.deep.equal([]);
    });
});
