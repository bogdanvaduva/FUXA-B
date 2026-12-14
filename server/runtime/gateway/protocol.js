/**
 * Gateway protocol: messages exchanged on the WebSocket between a gateway (settings.role 'gateway')
 * and the main server (path <basePath>/gateway). Every message is a JSON object { t: <type>, ... }.
 *
 * Gateway -> server
 *   values    { t, items: [{ p, d, v: { <tagId>: [value, ts] } }], snapshot? }   tag changes; snapshot: all the values,
 *                                                                               sent after every (re)connection
 *   backfill  { t, items: [{ p, d, v: { <tagId>: [value, ts] } }], seq? }        samples read while disconnected,
 *                                                                               sent before the snapshot (DAQ only);
 *                                                                               with seq the server answers backfill-ack
 *   health    { t, items: [{ p, d, status, lastRead, error? }], plugins? }        device status, every HEALTH_INTERVAL;
 *                                                                               error: why a device has no driver; plugins:
 *                                                                               { installed: { name: version }, failed:
 *                                                                               [{ name, version, error, time }] } when it
 *                                                                               changed and after each connection (spec 020)
 *   result    { t, req, ok, value?, error? }                                     answer to a server request
 * Server -> gateway
 *   config    { t, rev, projects: [{ id, name, devices: [{ device, security }] }], ack, plugins? }  devices assigned
 *                                                                               to the gateway; ack: the server confirms
 *                                                                               backfill chunks; plugins: [{ name, version }]
 *                                                                               the devices need, installed by the gateway
 *   backfill-ack { t, seq }                                                       backfill chunk seq received: the gateway
 *                                                                               may delete it (at-least-once delivery)
 *   write     { t, req, p, d, tag, value }                                       write a tag (engineering value)
 *   browse    { t, req, p, d, node }                                             browse a device (OPC UA, BACnet)
 *   attributes { t, req, p, d, node }                                            read a node attribute (OPC UA)
 *
 * p = numeric project id, d = device id (unique only inside a project), ts = gateway time in ms.
 */

'use strict';

const PATH = '/gateway';
const HEADER_GATEWAY_ID = 'x-gateway-id';
const HEADER_API_KEY = 'x-api-key';
const HEADER_VERSION = 'x-gateway-version';

const MessageType = {
    VALUES: 'values',
    BACKFILL: 'backfill',
    BACKFILL_ACK: 'backfill-ack',
    HEALTH: 'health',
    RESULT: 'result',
    CONFIG: 'config',
    WRITE: 'write',
    BROWSE: 'browse',
    ATTRIBUTES: 'attributes',
};

const HEALTH_INTERVAL = 2000;           // ms, gateway -> server device status
const REQUEST_TIMEOUT = 10000;          // ms, server request (write, browse) without result
const GATEWAY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Key of a device in a gateway that serves several projects (device ids repeat across projects)
 */
function deviceKey(projectId, deviceId) {
    return `${projectId}:${deviceId}`;
}

function isValidGatewayId(id) {
    return typeof id === 'string' && GATEWAY_ID_PATTERN.test(id);
}

/**
 * Gateway that owns the device, or null when the main server reads it
 */
function deviceGateway(device) {
    return device && isValidGatewayId(device.gateway) ? device.gateway : null;
}

function encode(message) {
    return JSON.stringify(message);
}

function decode(data) {
    try {
        const message = JSON.parse(data.toString());
        return message && typeof message.t === 'string' ? message : null;
    } catch (err) {
        return null;
    }
}

module.exports = {
    PATH,
    HEADER_GATEWAY_ID,
    HEADER_API_KEY,
    HEADER_VERSION,
    MessageType,
    HEALTH_INTERVAL,
    REQUEST_TIMEOUT,
    deviceKey,
    isValidGatewayId,
    deviceGateway,
    encode,
    decode,
};
