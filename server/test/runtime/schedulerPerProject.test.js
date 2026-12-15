'use strict';

/**
 * Scheduler per project with the last_run guard (spec 021 TASK-012): each project has its own scheduler
 * service; a slot that already ran (another server, a takeover) does not run again.
 */

const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const schedule = require('node-schedule');
const sinon = require('sinon');

const schedulerService = require('../../runtime/scheduler/scheduler-service');
const schedulerStorage = require('../../runtime/scheduler/scheduler-storage');
const prjstorage = require('../../runtime/project/prjstorage');
const projectRuntime = require('../../runtime/project-runtime');

const PG_URL = process.env.FUXA_TEST_PG;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function schedulerData(device) {
    return {
        settings: { devices: [device], deviceActions: [] },
        schedules: { [device.name]: [{ id: 'ev1', startTime: '06:00', endTime: '07:00', days: [true, true, true, true, true, true, true] }] }
    };
}

function projectWith(schedulerId, device) {
    return {
        hmi: { views: [{ items: { [schedulerId]: { id: schedulerId, type: 'svg-ext-own_ctrl-scheduler', property: { devices: [device], deviceActions: [] } } } }] }
    };
}

function fakeRuntime(storage, project, writes) {
    return {
        project: { getProject: async () => project },
        schedulerStorage: storage,
        devices: {
            setTagValue: async (id, value) => { writes.push({ id, value }); return true; },
            getDeviceIdFromTag: id => id.split('.')[0],
            getDeviceValue: () => null,
            getDevicesValues: () => ({})
        },
        events: new EventEmitter(),
        io: new EventEmitter(),
        scriptsMgr: { runScript: async () => {} },
        logger: quiet
    };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 60));

describe('Scheduler per project with the run guard (spec 021 TASK-012)', function () {
    this.timeout(30000);
    let expect, jobs, stub, workDir, services;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        jobs = [];
        services = [];
        stub = sinon.stub(schedule, 'scheduleJob').callsFake((rule, fn) => {
            const job = { rule, fn, cancel: sinon.spy(() => true) };
            jobs.push(job);
            return job;
        });
    });

    afterEach(async () => {
        services.forEach(s => s.dispose());
        stub.restore();
        schedulerStorage.close();
        try { prjstorage.close(); } catch (_) {}
        await settle();
        if (workDir) {
            try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
            workDir = null;
        }
    });

    function newService() {
        const service = schedulerService.create();
        services.push(service);
        return service;
    }

    async function sqliteStore() {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sched-prj-'));
        const settings = { workDir, storage: { type: 'sqlite' } };
        await prjstorage.init(settings, quiet);
        await schedulerStorage.init(settings, quiet);
        await prjstorage.setDefault();
        const pa = await prjstorage.getProjectId('');
        await prjstorage.switchTo({ workDir, storage: { type: 'sqlite', project: 'pb' } }, { empty: true });
        const pb = await prjstorage.getProjectId('pb');
        await prjstorage.switchTo(settings, { use: true });
        return { pa, pb };
    }

    it('the schedulers of A and B run in their own projects (AC 1)', async () => {
        const { pa, pb } = await sqliteStore();
        const pumpA = { name: 'PumpA', variableId: 'devA.pump' };
        const pumpB = { name: 'PumpB', variableId: 'devB.pump' };
        await schedulerStorage.forProject(pa).setSchedulerData('sa', schedulerData(pumpA));
        await schedulerStorage.forProject(pb).setSchedulerData('sb', schedulerData(pumpB));
        const writesA = [];
        const writesB = [];
        const a = newService();
        const b = newService();
        await a.init({}, quiet, fakeRuntime(schedulerStorage.forProject(pa), projectWith('sa', pumpA), writesA));
        await a.loadSchedulers();
        const jobsOfA = jobs.length;
        await b.init({}, quiet, fakeRuntime(schedulerStorage.forProject(pb), projectWith('sb', pumpB), writesB));
        await b.loadSchedulers();
        expect(jobsOfA).to.equal(2);
        expect(jobs).to.have.length(4);

        await jobs[2].fn(new Date(2026, 11, 15, 6, 0));      // B's start
        expect(writesB).to.deep.equal([{ id: 'devB.pump', value: 1 }]);
        expect(writesA).to.deep.equal([]);
        await jobs[0].fn(new Date(2026, 11, 15, 6, 0));      // A's start
        expect(writesA).to.deep.equal([{ id: 'devA.pump', value: 1 }]);
        expect(writesB).to.have.length(1);

        // stopping B leaves A's jobs
        b.dispose();
        expect(jobs[2].cancel.called && jobs[3].cancel.called).to.equal(true);
        expect(jobs[0].cancel.called || jobs[1].cancel.called).to.equal(false);
    });

    it('a slot recorded in last_run does not run again on another instance (AC 2)', async () => {
        const { pa } = await sqliteStore();
        const pump = { name: 'Pump', variableId: 'dev.pump' };
        await schedulerStorage.forProject(pa).setSchedulerData('s1', schedulerData(pump));
        const writes1 = [];
        const writes2 = [];
        const first = newService();
        await first.init({}, quiet, fakeRuntime(schedulerStorage.forProject(pa), projectWith('s1', pump), writes1));
        await first.loadSchedulers();
        const second = newService();       // another server taking the schedulers over
        await second.init({}, quiet, fakeRuntime(schedulerStorage.forProject(pa), projectWith('s1', pump), writes2));
        await second.loadSchedulers();

        const slot = new Date(2026, 11, 15, 6, 0);
        await jobs[0].fn(slot);
        await jobs[2].fn(slot);             // same slot on the other instance
        expect(writes1).to.deep.equal([{ id: 'dev.pump', value: 1 }]);
        expect(writes2).to.deep.equal([]);

        // the end of the slot is its own key; the next day's slot runs
        await jobs[3].fn(new Date(2026, 11, 15, 7, 0));
        expect(writes2).to.deep.equal([{ id: 'dev.pump', value: 0 }]);
        await jobs[2].fn(new Date(2026, 11, 16, 6, 0));
        expect(writes2).to.deep.equal([{ id: 'dev.pump', value: 0 }, { id: 'dev.pump', value: 1 }]);

        const stored = await prjstorage.getScheduler('s1', pa);
        expect(stored.lastRun).to.deep.equal({
            'Pump/ev1/on': new Date(2026, 11, 16, 6, 0).getTime(),
            'Pump/ev1/off': new Date(2026, 11, 15, 7, 0).getTime()
        });
        // saving the scheduler again keeps the guard
        await schedulerStorage.forProject(pa).setSchedulerData('s1', schedulerData(pump));
        expect((await prjstorage.getScheduler('s1', pa)).lastRun).to.have.property('Pump/ev1/on');
    });

    it('a guard that fails lets the slot run (logged)', async () => {
        const writes = [];
        const warnings = [];
        const pump = { name: 'Pump', variableId: 'dev.pump' };
        const rows = new Map([['s1', schedulerData(pump)]]);
        const storage = {
            getAllSchedulers: async () => Array.from(rows, ([id, data]) => ({ id, data: structuredClone(data) })),
            getSchedulerData: async id => structuredClone(rows.get(id)),
            setSchedulerData: async () => ({ changes: 1 }),
            deleteSchedulerData: async () => ({ changes: 1 }),
            claimSlot: async () => { throw new Error('store down'); }
        };
        const service = newService();
        await service.init({}, Object.assign({}, quiet, { warn: m => warnings.push(m) }), fakeRuntime(storage, projectWith('s1', pump), writes));
        await service.loadSchedulers();
        await jobs[0].fn(new Date());
        expect(writes).to.deep.equal([{ id: 'dev.pump', value: 1 }]);
        expect(warnings.some(m => /run guard of s1 not available \(store down\)/.test(m))).to.equal(true);
    });

    it('claimSchedulerSlot: once per slot, later slots run, unknown scheduler not guarded (SQLite)', async () => {
        const { pa } = await sqliteStore();
        await prjstorage.setScheduler('s1', { x: 1 }, pa);
        expect(await prjstorage.claimSchedulerSlot('s1', 'k', 1000, pa)).to.equal(true);
        expect(await prjstorage.claimSchedulerSlot('s1', 'k', 1000, pa)).to.equal(false);
        expect(await prjstorage.claimSchedulerSlot('s1', 'k', 500, pa)).to.equal(false);
        expect(await prjstorage.claimSchedulerSlot('s1', 'k', 2000, pa)).to.equal(true);
        expect(await prjstorage.claimSchedulerSlot('s1', 'other', 1000, pa)).to.equal(true);
        expect(await prjstorage.claimSchedulerSlot('missing', 'k', 1000, pa)).to.equal(true);
    });

    describe('PostgreSQL', () => {
        let suffix;

        before(function () {
            if (!PG_URL) {
                this.skip();
            }
        });

        afterEach(async () => {
            if (!suffix) {
                return;
            }
            const { Pool } = require('pg');
            const pool = new Pool({ connectionString: PG_URL });
            try {
                await pool.query(`DROP SCHEMA IF EXISTS fuxa_schedslot_${suffix} CASCADE`);
            } finally {
                await pool.end();
            }
        });

        it('two servers claiming the same slot at once: exactly one runs it', async () => {
            suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
            const url = new URL(PG_URL);
            workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sched-pg-'));
            const settings = {
                workDir, storage: { type: 'postgres', postgres: {
                    host: url.hostname, port: Number(url.port) || 5432, database: url.pathname.slice(1),
                    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
                    schema: 'fuxa_schedslot_' + suffix, maxPoolSize: 6
                } }
            };
            await prjstorage.init(settings, quiet);
            await prjstorage.setDefault();
            await prjstorage.setScheduler('s1', { x: 1 });
            const results = await Promise.all([1, 2, 3, 4].map(() => prjstorage.claimSchedulerSlot('s1', 'k', 5000)));
            expect(results.filter(Boolean)).to.have.length(1);
            expect((await prjstorage.getScheduler('s1')).lastRun).to.deep.equal({ k: 5000 });
        });
    });

    describe('in a project runtime', () => {
        it('creates its own scheduler, forwards subscribed tag changes, disposes it on stop', async () => {
            const pump = { name: 'Pump', variableId: 'devB.pump' };
            const rows = new Map([['sb', schedulerData(pump)]]);
            const storage = {
                getAllSchedulers: async () => Array.from(rows, ([id, data]) => ({ id, data: structuredClone(data) })),
                getSchedulerData: async id => structuredClone(rows.get(id)),
                setSchedulerData: async () => ({ changes: 1 }),
                deleteSchedulerData: async () => ({ changes: 1 })
            };
            const storageOf = [];
            const writes = [];
            const tagChanges = [];
            let ctx = null;
            const prt = projectRuntime.create({
                project: { id: 9, name: 'pb' },
                runtime: { logger: quiet, settings: {}, checkPermission: () => ({ show: true, enabled: true }) },
                readProject: async () => Object.assign({ devices: {} }, projectWith('sb', pump)),
                getDeviceSecurity: async () => null,
                devicesFactory: () => ({
                    init(context) { ctx = context; },
                    async start() {}, async stop() {},
                    setTagValue: async (id, value) => { writes.push({ id, value }); return true; },
                    getDeviceIdFromTag: id => id.split('.')[0],
                    getDeviceValue: () => null,
                    getDevicesValues: () => ({})
                }),
                daqFactory: () => ({ init() {}, reset() {} }),
                sendValues() {},
                sendStatus() {},
                managers: {},
                scheduler: { create: schedulerService.create, storageOf: (pid) => { storageOf.push(pid); return storage; } }
            });
            await prt.start();
            expect(prt.info().state).to.equal('running');
            expect(storageOf).to.deep.equal([9]);
            expect(prt.scheduler).to.not.equal(null);
            expect(jobs).to.have.length(2);

            ctx.events.on('tag-value:changed', (tag) => tagChanges.push(tag.id));
            ctx.events.emit('device-value:changed', { id: 'devB', values: { 'devB.pump': { id: 'devB.pump', value: 1 }, 'devB.other': { id: 'devB.other', value: 2 } } });
            expect(tagChanges).to.deep.equal(['devB.pump']);
            // master control: outside its slot the scheduler sets the changed tag back to 0
            await settle();
            expect(writes[writes.length - 1]).to.deep.equal({ id: 'devB.pump', value: 0 });

            writes.length = 0;
            await jobs[0].fn(new Date());
            expect(writes).to.deep.equal([{ id: 'devB.pump', value: 1 }]);

            await prt.stop();
            expect(jobs.every(job => job.cancel.called)).to.equal(true);
            expect(prt.scheduler).to.equal(null);
        });
    });
});
