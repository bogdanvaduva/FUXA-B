'use strict';

/**
 * Code paths that referenced undefined names (found by eslint no-undef, not reached by the other tests):
 * fuxaserver polling overload, runtime.checkPermissionEnabled for a user without roles, utils.isPlainObject.
 */

const assert = require('node:assert/strict');
const EventEmitter = require('events');
const utils = require('../../runtime/utils');
const fuxaserver = require('../../runtime/devices/fuxaserver');
const { createLiveRuntime } = require('../helpers/live-runtime');

const logger = { info() { }, warn() { }, error() { }, debug() { } };

describe('latent reference errors', function () {

    describe('fuxaserver polling overload', function () {
        it('clears the values instead of throwing at the third overlapping poll', async function () {
            const events = new EventEmitter();
            const emitted = [];
            // the driver emits its live object: keep the value at the time of the event
            events.on('device-value:changed', (event) => emitted.push(event.values.t1 ? event.values.t1.value : undefined));
            const device = fuxaserver.create({ id: 'srv', name: 'srv', tags: {} }, logger, events);
            device.load({ id: 'srv', name: 'srv', tags: { t1: { id: 't1', name: 't1', type: 'number', init: '5' } } });

            // the first poll waits on its first await: the three next ones overlap it
            const polls = [device.polling(), device.polling(), device.polling(), device.polling()];
            const results = await Promise.allSettled(polls);

            assert.deepEqual(results.map(r => r.status), ['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
            assert.ok(emitted.includes(null), 'the values were cleared');
            // polling goes on afterwards
            await device.polling();
        });
    });

    describe('runtime.checkPermissionEnabled', function () {
        let fixture;

        before(async function () {
            fixture = await createLiveRuntime();
        });

        after(async function () {
            await fixture.close();
        });

        it('checks the bitmask of a user without roles', function () {
            const check = fixture.runtime.checkPermissionEnabled;
            assert.equal(check(4, 4), true);
            assert.equal(check(4, 8), false);
            assert.equal(check(4, undefined), true);
            assert.equal(check(-1, 8), true);
        });

        it('checks the roles of a user with roles', function () {
            const check = fixture.runtime.checkPermissionEnabled;
            const user = { info: { roles: ['operator'] } };
            assert.equal(check(user, { enabled: ['operator'] }, 'enabled'), true);
            assert.equal(check(user, { enabled: ['admin'] }, 'enabled'), false);
            assert.equal(check(user, undefined, 'enabled'), false);
        });
    });

    describe('utils.isPlainObject', function () {
        it('is true only for plain objects', function () {
            assert.equal(utils.isPlainObject({}), true);
            assert.equal(utils.isPlainObject({ a: 1 }), true);
            assert.equal(utils.isPlainObject(Object.create(null)), true);
            assert.equal(utils.isPlainObject([]), false);
            assert.equal(utils.isPlainObject(null), false);
            assert.equal(utils.isPlainObject(new Date()), false);
            assert.equal(utils.isPlainObject(new (class A { })()), false);
            assert.equal(utils.isPlainObject('x'), false);
        });
    });
});
