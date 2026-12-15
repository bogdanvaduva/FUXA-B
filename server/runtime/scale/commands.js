/**
 * Commands on a worker (docs/specs/021-horizontal-scaling, design §4.5): the commands sent to this node
 * over the bus are run on the local devices manager of the project (and, from TASK-019, on its alarms
 * and scripts). A command past its deadline is dropped by the bus; a device this node no longer owns
 * is answered no-owner. The front checked the user's permissions before sending (FR-28).
 */

'use strict';

const { busError } = require('./bus');

// the devices functions a command may call
const DEVICE_CALLS = {
    write: ['setTagValue', 'setDeviceValue'],
    browse: ['browseDevice', 'browseForDevices'],
    attributes: ['readNodeAttribute'],
    'device-call': ['getDeviceTagsResult', 'enableDevice', 'setTagDaqSettings', 'setDeviceProperty']
};

/**
 * @param {*} options {
 *   bus, logger,
 *   devicesOf: (projectId) => devices manager | null
 *   owns: (projectId, deviceId) => boolean          // the shard of the device is held here (stage 3)
 * }
 */
function create(options) {
    const handlers = new Map();
    var server = null;

    for (const type of Object.keys(DEVICE_CALLS)) {
        handlers.set(type, _deviceCall);
    }

    async function _deviceCall(cmd) {
        if (!DEVICE_CALLS[cmd.type].includes(cmd.fn)) {
            throw busError('refused', `${cmd.fn} is not a ${cmd.type} command`);
        }
        if (options.owns && !options.owns(cmd.projectId, cmd.deviceId)) {
            throw busError('no-owner', `the device ${cmd.deviceId} is not run here`);
        }
        const devices = options.devicesOf ? options.devicesOf(cmd.projectId) : null;
        if (!devices || typeof devices[cmd.fn] !== 'function') {
            throw busError('no-owner', `the project ${cmd.projectId} is not run here`);
        }
        const result = await devices[cmd.fn](...(Array.isArray(cmd.args) ? cmd.args : []));
        return result === undefined ? null : result;
    }

    /**
     * Add a command type (alarm-ack, run-script, ...)
     */
    function register(type, handler) {
        handlers.set(type, handler);
    }

    async function _handle(cmd) {
        const handler = handlers.get(cmd.type);
        if (!handler) {
            throw busError('refused', `unknown command ${cmd.type}`);
        }
        return handler(cmd);
    }

    function start() {
        if (!server) {
            server = options.bus.serveCommands(_handle);
        }
        return server.ready;
    }

    function stop() {
        if (server) {
            server.stop();
            server = null;
        }
    }

    return { start, stop, register, handle: _handle };
}

module.exports = { create, DEVICE_CALLS };
