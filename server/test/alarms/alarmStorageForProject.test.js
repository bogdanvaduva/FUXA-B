'use strict';

/**
 * Alarm storage per project (spec 021 TASK-010): alarmstorage.forProject(id) binds every query to
 * that project, on both store types (PostgreSQL with FUXA_TEST_PG).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const prjstorage = require('../../runtime/project/prjstorage');
const alarmstorage = require('../../runtime/alarms/alarmstorage');

const PG_URL = process.env.FUXA_TEST_PG;

function storedAlarm(id, ontime, value) {
    return {
        getId: () => id, type: 'highhigh', status: 'NA', ontime: ontime, offtime: 0, acktime: 0,
        userack: '', value: value, toremove: false, subproperty: { group: 'g', text: id }
    };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 60));

describe('Alarm storage per project (spec 021 TASK-010)', function () {
    this.timeout(30000);
    let expect, workDir, pgSuffix;
    const logger = { info: () => {}, warn: () => {}, error: () => {} };

    before(async () => {
        expect = (await import('chai')).expect;
    });

    function pgBlock() {
        const url = new URL(PG_URL);
        return {
            host: url.hostname, port: Number(url.port) || 5432, database: url.pathname.slice(1),
            user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
            schema: 'fuxa_alrprj_' + pgSuffix, maxPoolSize: 4,
        };
    }

    const stores = [
        { label: 'SQLite', settings: (project) => ({ workDir, storage: Object.assign({ type: 'sqlite' }, project ? { project } : {}) }) },
        { label: 'PostgreSQL', pg: true, settings: (project) => ({ workDir, storage: Object.assign({ type: 'postgres', postgres: pgBlock() }, project ? { project } : {}) }) },
    ];

    stores.forEach(store => {
        describe(store.label, () => {
            before(function () {
                if (store.pg && !PG_URL) {
                    this.skip();
                }
            });

            beforeEach(() => {
                workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-alr-prj-'));
                pgSuffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
            });

            afterEach(async () => {
                await alarmstorage.close();
                await settle();
                if (store.pg) {
                    const { Pool } = require('pg');
                    const pool = new Pool({ connectionString: PG_URL });
                    try {
                        await pool.query(`DROP SCHEMA IF EXISTS fuxa_alrprj_${pgSuffix} CASCADE`);
                    } finally {
                        await pool.end();
                    }
                }
                try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
            });

            it('each project sees only its own state and history (AC 1)', async () => {
                await alarmstorage.init(store.settings(), logger);
                await prjstorage.setDefault();
                await prjstorage.switchTo(store.settings('pb'), { empty: true, title: 'B' });
                const pa = await prjstorage.getProjectId('');
                const pb = await prjstorage.getProjectId('pb');
                const a = alarmstorage.forProject(pa);
                const b = alarmstorage.forProject(pb);
                expect(await a.init()).to.equal(false);

                await a.setAlarms([storedAlarm('ta^~^highhigh', 1000, 91)]);
                await b.setAlarms([storedAlarm('tb^~^highhigh', 2000, 95), storedAlarm('tc^~^highhigh', 3000, 97)]);

                expect((await a.getAlarms()).map(r => r.nametype)).to.deep.equal(['ta^~^highhigh']);
                expect((await b.getAlarms()).map(r => r.nametype)).to.deep.equal(['tb^~^highhigh', 'tc^~^highhigh']);
                expect((await a.getAlarmsHistory(0, 10000)).map(r => r.value)).to.deep.equal(['91']);
                expect((await b.getAlarmsHistory(0, 10000)).map(r => r.value)).to.deep.equal(['97', '95']);
                // the module functions act on the open project (pb after the switch)
                expect((await alarmstorage.getAlarms()).map(r => r.nametype)).to.deep.equal(['tb^~^highhigh', 'tc^~^highhigh']);

                await b.removeAlarm(storedAlarm('tb^~^highhigh'));
                expect((await b.getAlarms()).map(r => r.nametype)).to.deep.equal(['tc^~^highhigh']);
                await b.clearAlarmsHistory(new Date(2500));
                expect((await b.getAlarmsHistory(0, 10000)).map(r => r.value)).to.deep.equal(['97']);
                await b.clearAlarms(true);
                expect(await b.getAlarms()).to.deep.equal([]);
                expect(await b.getAlarmsHistory(0, 10000)).to.deep.equal([]);

                // A untouched
                expect((await a.getAlarms()).map(r => r.nametype)).to.deep.equal(['ta^~^highhigh']);
                expect((await a.getAlarmsHistory(0, 10000)).map(r => r.value)).to.deep.equal(['91']);
                await a.close();
                expect((await a.getAlarms()).length).to.equal(1);
            });

            it('requires a project id', () => {
                expect(() => alarmstorage.forProject()).to.throw(/project id/);
            });
        });
    });
});
