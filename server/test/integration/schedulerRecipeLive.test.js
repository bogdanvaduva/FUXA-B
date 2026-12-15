'use strict';

// TASK-004 (docs/specs/001-project-live-updates): scheduler and recipe updates through the live channel

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');
const { createRequire } = require('node:module');
const { createLiveRuntime, token } = require('../helpers/live-runtime');

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * The real scheduler-service, with its internal functions exposed to the test
 */
function loadScheduler() {
    const filename = path.join(__dirname, '../../runtime/scheduler/scheduler-service.js');
    const source = fs.readFileSync(filename, 'utf8') +
        '\nmodule.exports.__test = { activeEventModeSchedules, checkAndNotifyEventState, handleSetValue, handleToggleValue, removeOneTimeEvent };';
    const context = {
        module: { exports: {} }, console, setTimeout, clearTimeout, setInterval, clearInterval, Date,
        require: createRequire(filename)
    };
    vm.runInNewContext(source, context, { filename });
    return context.module.exports;
}

describe('scheduler and recipe updates through the live channel', () => {
    let fixture;
    let subscribed;
    let unsubscribed;
    let denied;
    let scheduler;
    let tagValue;

    beforeEach(async () => {
        fixture = await createLiveRuntime({
            current: 'a',
            settings: { broadcastAll: false },
            projects: { a: { id: 3, permission: { groups: 4 } } }
        });
        await fixture.runtime.start();
        subscribed = await fixture.attached(token('operator', 4));
        unsubscribed = await fixture.attached(token('viewer', 4));
        denied = await fixture.attached(token('visitor', 2));
        subscribed.emit('device-tags-subscribe', { tagsId: ['t1'] });
        unsubscribed.emit('device-tags-subscribe', { tagsId: ['t2'] });
        denied.emit('device-tags-subscribe', { tagsId: ['t1'] });
        await fixture.settle(subscribed, unsubscribed, denied);

        tagValue = 0;
        const rt = fixture.runtime;
        scheduler = loadScheduler();
        scheduler.init({}, quiet, {
            get live() { return rt.live; },
            emitDeviceValues: rt.emitDeviceValues,
            io: new EventEmitter(),
            events: new EventEmitter(),
            devices: {
                getDeviceIdFromTag: () => 'd1',
                getDeviceValue: () => ({ value: tagValue }),
                setTagValue: async (id, value) => { tagValue = value; return true; }
            },
            schedulerStorage: {
                getSchedulerData: async () => ({ schedules: { dev: [{ id: 'e1' }] } }),
                setSchedulerData: async () => {}
            }
        });
    });

    afterEach(async () => {
        scheduler && scheduler.stopAllSchedulers();
        await fixture.close();
    });

    function nothingTo(client, events) {
        for (const event of events) {
            assert.deepEqual(fixture.receivedOf(client, event), [], event);
        }
    }

    it('sends scheduler active, remaining and updated only to the granted clients', async () => {
        const internal = scheduler.__test;
        internal.activeEventModeSchedules.set('e2', { endTime: Date.now() + 60000 });
        internal.checkAndNotifyEventState('s1', { name: 'dev' }, { eventMode: true, id: 'e2', duration: 60 }, 0, []);
        internal.activeEventModeSchedules.delete('e2');
        await internal.removeOneTimeEvent('s1', 'dev', 0, 'e1');
        await fixture.settle(subscribed, unsubscribed, denied);
        for (const client of [subscribed, unsubscribed]) {
            assert.equal(fixture.receivedOf(client, 'scheduler:event-active').length, 1);
            assert.equal(fixture.receivedOf(client, 'scheduler:remaining-time').length, 1);
            assert.equal(fixture.receivedOf(client, 'scheduler:updated').length, 1);
        }
        nothingTo(denied, ['scheduler:event-active', 'scheduler:remaining-time', 'scheduler:updated']);
    });

    it('sends a scheduler set value only to the granted client subscribed to the tag (R1)', async () => {
        await scheduler.__test.handleSetValue({
            actoptions: { variable: { variableId: 't1', variableRaw: { type: 'number' } } }, actparam: '12'
        });
        await scheduler.__test.handleToggleValue({ actoptions: { variable: { variableId: 't1' } } });
        await fixture.settle(subscribed, unsubscribed, denied);
        const values = fixture.receivedOf(subscribed, 'device-values').map(message => message.values.map(tag => [tag.id, tag.value]));
        assert.deepEqual(values, [[['t1', 12]], [['t1', 0]]]);
        // spec 021 FR-3: no message at all to the client not subscribed (before: two empty lists)
        assert.deepEqual(fixture.receivedOf(unsubscribed, 'device-values'), []);
        nothingTo(denied, ['device-values']);
    });

    it('sends recipe progress only to the granted clients', async () => {
        const recipeService = require('../../runtime/recipes/recipe-service');
        const rt = fixture.runtime;
        recipeService.init({}, quiet, {
            get live() { return rt.live; },
            recipeStorage: {
                getRecipeData: async () => ({ entries: [{ id: 'entry', tagId: 't1', value: 7 }] }),
                setRecipeData: async () => {}
            },
            devices: { getTagValue: async () => 7, setTagValue: async () => ({}) }
        });
        await recipeService.downloadRecipe('r1');
        await fixture.settle(subscribed, unsubscribed, denied);
        const progress = (client) => client.received.filter(([event]) => event.startsWith('recipe:'));
        assert.ok(progress(subscribed).length > 0);
        assert.equal(progress(unsubscribed).length, progress(subscribed).length);
        assert.deepEqual(progress(denied), []);
    });
});
