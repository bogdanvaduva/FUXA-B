'use strict';

/**
 * SQLite project store: the alarm writes (spec 007) and the project saves share one
 * connection, so their transactions must not overlap. Before the queue, a second BEGIN
 * failed and its ROLLBACK undid the transaction already open.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const prjstorage = require('../../runtime/project/prjstorage');

function makeLogger(errors) {
    return { info: () => {}, warn: () => {}, error: (msg) => errors.push(msg) };
}

describe('SQLite project store: concurrent transactions', () => {
    let expect;
    let workDir;
    let errors;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(async () => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sqlite-tx-'));
        errors = [];
        await prjstorage.init({ workDir }, makeLogger(errors));
    });

    afterEach(async () => {
        prjstorage.close();
        await new Promise(resolve => setTimeout(resolve, 50));
        fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    const alarmRow = (i) => ({
        nametype: `alarm${i}^~^high`, type: 'high', status: 'N', text: 't', grp: '',
        ontime: 1000 + i, offtime: null, acktime: null, userack: '', value: '1', toremove: false
    });

    it('runs project saves and alarm writes started together without losing either', async () => {
        const work = [];
        for (let i = 0; i < 20; i++) {
            work.push(prjstorage.setSections([
                { table: prjstorage.TableType.VIEWS, name: `view${i}`, value: { id: `view${i}` } },
                { table: prjstorage.TableType.VIEWS, name: `view${i}b`, value: { id: `view${i}b` } }
            ]));
            work.push(prjstorage.setAlarmRows([alarmRow(i)]));
        }
        await Promise.all(work);

        expect(errors).to.deep.equal([]);
        const views = await prjstorage.getSection(prjstorage.TableType.VIEWS);
        expect(views).to.have.lengthOf(40);
        expect(await prjstorage.getAlarmState()).to.have.lengthOf(20);
        expect(await prjstorage.getAlarmHistory(0, Number.MAX_SAFE_INTEGER)).to.have.lengthOf(20);
    });

    it('a failing transaction rolls back only its own writes', async () => {
        const failing = prjstorage.setSections([
            { table: prjstorage.TableType.VIEWS, name: 'ok', value: {} },
            { table: 'not_a_table', name: 'bad', value: {} }
        ]);
        const alarms = prjstorage.setAlarmRows([alarmRow(1)]);
        const results = await Promise.allSettled([failing, alarms]);

        expect(results[0].status).to.equal('rejected');
        expect(results[1].status).to.equal('fulfilled');
        expect(await prjstorage.getSection(prjstorage.TableType.VIEWS)).to.have.lengthOf(0);
        expect(await prjstorage.getAlarmState()).to.have.lengthOf(1);
    });

    it('a write outside a transaction is not rolled back with the transaction open at that moment', async () => {
        let markOpen;
        const txOpen = new Promise(resolve => { markOpen = resolve; });
        const rows = [];
        for (let i = 0; i < 50; i++) {
            const row = { value: '{}' };
            Object.defineProperty(row, 'name', {
                get() {
                    if (i === 5) markOpen();
                    if (i === 49) throw new Error('bad row');
                    return `r${i}`;
                }
            });
            rows.push(row);
        }
        const failing = require('../../runtime/project/storage/sqlite').importProject({ [prjstorage.TableType.VIEWS]: rows });
        await txOpen;
        const single = prjstorage.setSection({ table: prjstorage.TableType.VIEWS, name: 'kept', value: { id: 'kept' } });
        const results = await Promise.allSettled([failing, single]);

        expect(results[0].status).to.equal('rejected');
        expect(results[1].status).to.equal('fulfilled');
        const views = await prjstorage.getSection(prjstorage.TableType.VIEWS);
        expect(views.map(v => v.name || v.id || v)).to.have.lengthOf(1);
    });
});
