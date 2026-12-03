'use strict';

/**
 * Project changed by another FUXA instance: the runtime reloads the project and updates only
 * the devices / managers of the changed tables (no full restart)
 */

const { applyExternalChange } = require('../../runtime/project/external-change');

describe('Project external change (no full restart)', function () {
    let expect, ctx, calls, stored, current;

    before(async function () {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        calls = [];
        const mgr = (name) => ({ reset: () => calls.push(`${name}.reset`) });
        current = {
            d1: { id: 'd1', name: 'D1', enabled: true, property: { address: 'a' } },
            d2: { id: 'd2', name: 'D2', enabled: true, property: { address: 'b' } },
        };
        stored = JSON.parse(JSON.stringify(current));
        ctx = {
            project: {
                getDevices: () => current,
                load: async () => { current = JSON.parse(JSON.stringify(stored)); calls.push('project.load'); },
            },
            devices: {
                updateDevice: (dev) => calls.push(`update ${dev.id}`),
                removeDevice: (dev) => calls.push(`remove ${dev.id}`),
            },
            alarmsMgr: mgr('alarms'),
            notificatorMgr: mgr('notifications'),
            scriptsMgr: mgr('scripts'),
            jobsMgr: mgr('jobs'),
        };
    });

    it('restarts only the changed and added devices, stops the removed ones, then resets the alarms', async () => {
        stored.d1.property.address = 'changed';
        delete stored.d2;
        stored.d3 = { id: 'd3', name: 'D3', enabled: true, property: {} };
        const result = await applyExternalChange(['devices'], ctx);
        expect(calls).to.deep.equal(['project.load', 'update d1', 'update d3', 'remove d2', 'alarms.reset']);
        expect(result.devices).to.deep.equal({ updated: ['d1', 'd3'], removed: ['d2'] });
    });

    it('touches no device when the devices rows did not change', async () => {
        await applyExternalChange(['devices'], ctx);
        expect(calls).to.deep.equal(['project.load']);
    });

    it('restarts all the devices on a devicesSecurity change (credentials)', async () => {
        await applyExternalChange(['devicesSecurity'], ctx);
        expect(calls).to.deep.equal(['project.load', 'update d1', 'update d2', 'alarms.reset']);
    });

    it('resets only the managers of the changed tables, once each', async () => {
        await applyExternalChange(['alarms', 'notifications', 'scripts', 'reports'], ctx);
        expect(calls).to.deep.equal(['project.load', 'alarms.reset', 'notifications.reset', 'scripts.reset', 'jobs.reset']);
    });

    it('reloads the project only for views, texts and general', async () => {
        const result = await applyExternalChange(['views', 'texts', 'general'], ctx);
        expect(calls).to.deep.equal(['project.load']);
        expect(result.reset).to.deep.equal([]);
    });
});
