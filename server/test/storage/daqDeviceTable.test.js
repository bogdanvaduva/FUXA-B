'use strict';

/**
 * Per-device DAQ table: a device can define its own table for where its data are saved
 * (`device.daqSettings.tableName`). If no table is defined for a device, the app-level
 * DAQ table is used (`settings.daqstore.tableName`, else the backend default `data`).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

describe('DAQ per-device table', function () {
    let expect;

    before(async function () {
        expect = (await import('chai')).expect;
    });

    const tableNames = require('../../runtime/storage/table-name');
    const SqliteDB = require('../../runtime/storage/sqlite');

    const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

    function makeRuntime(devices) {
        return { project: { getDevices: () => devices } };
    }

    describe('table-name helpers', function () {
        it('resolves a per-device table name', function () {
            const runtime = makeRuntime({ d1: { id: 'd1', name: 'A', daqSettings: { tableName: 'plant_data' } } });
            expect(tableNames.getDeviceTableName(runtime, 'd1', noopLogger)).to.equal('plant_data');
        });

        it('returns empty when no device table is defined', function () {
            const runtime = makeRuntime({ d1: { id: 'd1', name: 'A' } });
            expect(tableNames.getDeviceTableName(runtime, 'd1', noopLogger)).to.equal('');
            expect(tableNames.getDeviceTableName(runtime, 'unknown', noopLogger)).to.equal('');
            expect(tableNames.getDeviceTableName({}, 'd1', noopLogger)).to.equal('');
        });

        it('ignores an invalid table name', function () {
            const runtime = makeRuntime({ d1: { id: 'd1', name: 'A', daqSettings: { tableName: 'bad-name!' } } });
            expect(tableNames.getDeviceTableName(runtime, 'd1', noopLogger)).to.equal('');
            expect(tableNames.sanitizeTableName('1abc', noopLogger)).to.equal('');
            expect(tableNames.sanitizeTableName('ok_name_1', noopLogger)).to.equal('ok_name_1');
            expect(tableNames.sanitizeTableName('   ', noopLogger)).to.equal('');
        });

        it('resolves the app-level table name', function () {
            expect(tableNames.getAppTableName({ daqstore: { tableName: 'app_tbl' } }, noopLogger)).to.equal('app_tbl');
            expect(tableNames.getAppTableName({ daqstore: {} }, noopLogger)).to.equal('');
            expect(tableNames.getAppTableName({}, noopLogger)).to.equal('');
        });

        it('resolves the table of the device owning a tag', function () {
            const runtime = makeRuntime({
                d1: { id: 'd1', name: 'A', tags: { t1: { id: 't1' } }, daqSettings: { tableName: 'plant_data' } },
                d2: { id: 'd2', name: 'B', tags: { t2: { id: 't2' } } },
            });
            expect(tableNames.getTagDeviceTableName(runtime, 't1', noopLogger)).to.equal('plant_data');
            expect(tableNames.getTagDeviceTableName(runtime, 't2', noopLogger)).to.equal('');
            expect(tableNames.getTagDeviceTableName(runtime, 'nope', noopLogger)).to.equal('');
        });
    });

    describe('SQLite DAQ storage', function () {
        let tmp;
        beforeEach(function () {
            tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-daq-'));
        });
        afterEach(async function () {
            await new Promise(resolve => setTimeout(resolve, 50));
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* best effort cleanup */ }
        });

        function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

        it('saves a device into its own table and reads it back', async function () {
            const settings = { dbDir: tmp, daqstore: {} };
            const node = SqliteDB.create(settings, noopLogger, 'dev1', null, 'my_custom_table');
            node.setCall((id) => ({ id, name: id, type: 'number' }));
            await wait(300);

            node.addDaqValues({ t1: { id: 't1', value: 42, daq: { enabled: true } } }, 'Dev1', 'dev1');
            await wait(300);
            node.addDaqValues({ t1: { id: 't1', value: 43, daq: { enabled: true } } }, 'Dev1', 'dev1');
            await wait(300);

            const rows = await node.getDaqValue('t1', 0, Date.now() + 10000);
            expect(rows.map(r => r.value)).to.deep.equal(['43']);

            // the value is stored in the custom table, not in 'data'
            const dbFile = fs.readdirSync(tmp).find(f => f.endsWith('.db') && f.includes('daq-data'));
            const sqlite3 = require('sqlite3').verbose();
            const db = new sqlite3.Database(path.join(tmp, dbFile));
            const tables = await new Promise((res, rej) => db.all("SELECT name FROM sqlite_master WHERE type='table'", (e, r) => e ? rej(e) : res(r)));
            expect(tables.map(t => t.name)).to.include('my_custom_table');
            expect(tables.map(t => t.name)).to.not.include('data');
            const stored = await new Promise((res, rej) => db.all('SELECT value FROM my_custom_table', (e, r) => e ? rej(e) : res(r)));
            expect(stored.map(r => r.value)).to.deep.equal(['43']);
            db.close();
            node.close();
        });

        it('defaults to the "data" table when no table is defined', async function () {
            const settings = { dbDir: tmp, daqstore: {} };
            const node = SqliteDB.create(settings, noopLogger, 'dev1', null, undefined);
            node.setCall((id) => ({ id, name: id, type: 'number' }));

            node.addDaqValues({ t1: { id: 't1', value: 1, daq: { enabled: true } } }, 'Dev1', 'dev1');
            await wait(300);
            node.addDaqValues({ t1: { id: 't1', value: 2, daq: { enabled: true } } }, 'Dev1', 'dev1');
            await wait(300);

            const dbFile = fs.readdirSync(tmp).find(f => f.endsWith('.db') && f.includes('daq-data'));
            const sqlite3 = require('sqlite3').verbose();
            const db = new sqlite3.Database(path.join(tmp, dbFile));
            const tables = await new Promise((res, rej) => db.all("SELECT name FROM sqlite_master WHERE type='table'", (e, r) => e ? rej(e) : res(r)));
            expect(tables.map(t => t.name)).to.include('data');
            db.close();
            node.close();
        });
    });
});
