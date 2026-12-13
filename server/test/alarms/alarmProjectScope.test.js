'use strict';

/**
 * Alarm state/history are scoped to the running project (spec 007):
 * through the real alarms manager and the real project storage facade,
 * switching project shows only that project's rows (AC-3), and the
 * restart(true) clear empties the state but keeps the history (FR-7).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('node:events');

const alarms = require('../../runtime/alarms');
const alarmstorage = require('../../runtime/alarms/alarmstorage');
const prjstorage = require('../../runtime/project/prjstorage');

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(condition, label) {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
        if (await condition()) {
            return;
        }
        await delay(100);
    }
    throw new Error('timeout waiting for ' + label);
}

describe('Alarm project scope', () => {
    let expect;
    let workDir;
    let manager;
    let logs;

    function makeLogger() {
        return {
            info: (msg) => logs.push(String(msg)),
            warn: () => {},
            error: (msg) => logs.push(String(msg))
        };
    }

    function makeRuntime(settings) {
        return {
            settings: settings,
            logger: makeLogger(),
            events: new EventEmitter(),
            devices: {
                getDeviceIdFromTag: () => 'device-a',
                getDeviceValue: () => null
            },
            project: { getAlarms: async () => [] },
            checkPermission: () => ({ show: true, enabled: true })
        };
    }

    function storedAlarm(text, ontime) {
        return {
            getId: () => 'shared^~^high',
            type: 'high',
            status: 'active',
            ontime: ontime,
            offtime: 0,
            acktime: 0,
            userack: '',
            value: 1,
            toremove: false,
            subproperty: { group: 'default', text: text }
        };
    }

    async function startManager(settings) {
        manager = alarms.create(makeRuntime(settings));
        manager.start();
        await waitFor(() => logs.some(msg => msg.includes('alarms.alarmstorage-init-successful!')), 'alarm storage init');
    }

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-alarm-scope-'));
        logs = [];
    });

    afterEach(async () => {
        if (manager) {
            manager.stop();
        }
        await alarmstorage.close();
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
        manager = null;
        workDir = null;
    });

    it('each project shows only its own state and history; clearing B leaves A untouched', async () => {
        const settingsA = { workDir: workDir };
        await prjstorage.init(settingsA, makeLogger());
        await prjstorage.setSection({ table: prjstorage.TableType.VIEWS, name: 'a-view', value: 1 });
        await alarmstorage.init(settingsA, makeLogger());
        await alarmstorage.setAlarms([storedAlarm('A alarm', 1710000001000)]);
        await startManager(settingsA);

        let history = await manager.getAlarmsHistory({ start: 0, end: Number.MAX_SAFE_INTEGER }, -1);
        expect(history.map(row => row.text)).to.deep.equal(['A alarm']);

        const settingsB = { workDir: workDir, storage: { type: 'sqlite', project: 'projb' } };
        await prjstorage.switchTo(settingsB, { empty: true });
        await alarmstorage.setAlarms([storedAlarm('B alarm', 1710000002000)]);

        history = await manager.getAlarmsHistory({ start: 0, end: Number.MAX_SAFE_INTEGER }, -1);
        expect(history.map(row => row.text)).to.deep.equal(['B alarm']);
        expect((await alarmstorage.getAlarms()).map(row => row.nametype)).to.deep.equal(['shared^~^high']);

        await alarmstorage.clearAlarms(true);
        history = await manager.getAlarmsHistory({ start: 0, end: Number.MAX_SAFE_INTEGER }, -1);
        expect(history).to.deep.equal([]);

        const settingsBack = { workDir: workDir, storage: { type: 'sqlite' } };
        await prjstorage.switchTo(settingsBack, { use: true });
        history = await manager.getAlarmsHistory({ start: 0, end: Number.MAX_SAFE_INTEGER }, -1);
        expect(history.map(row => row.text)).to.deep.equal(['A alarm']);
        expect((await alarmstorage.getAlarms()).map(row => row.nametype)).to.deep.equal(['shared^~^high']);
    });

    it('restart(true) clear empties the running project state and preserves its history', async () => {
        const settings = { workDir: workDir };
        await alarmstorage.init(settings, makeLogger());
        await alarmstorage.setAlarms([storedAlarm('Kept history', 1710000001000)]);
        await startManager(settings);
        await waitFor(async () => (await alarmstorage.getAlarms()).length === 1, 'loaded state');

        // what runtime.restart(true) does to the alarms manager
        manager.clear();
        manager.reset();

        await waitFor(async () => (await alarmstorage.getAlarms()).length === 0, 'state cleared on load');
        const history = await manager.getAlarmsHistory({ start: 0, end: Number.MAX_SAFE_INTEGER }, -1);
        expect(history.map(row => row.text)).to.deep.equal(['Kept history']);
    });
});
