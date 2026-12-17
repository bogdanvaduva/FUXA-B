'use strict';

// Modbus TCP connect (2026-12-17, 'PMP_Plaiului' in use): the library's TCP connect timeout was the 2 s request
// timeout and left the socket connecting; the socket opened later, so every retry was refused as "already open"
// with no reason ("connect error! undefined") and the device never polled.

const assert = require('assert').strict;
const EventEmitter = require('events');
const Module = require('module');
const sinon = require('sinon');

describe('Modbus connect', () => {
    let driver;
    let client;
    let port;
    let logger;
    let sandbox;
    let events;
    let statuses;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        port = { destroy: sandbox.spy() };
        client = {
            isOpen: false,
            _port: port,
            setID: sandbox.spy(),
            setTimeout: sandbox.spy(),
            connectTCP: sandbox.stub(),
        };
        logger = { info: sandbox.spy(), warn: sandbox.spy(), error: sandbox.spy() };
        events = new EventEmitter();
        statuses = [];
        events.on('device-status:changed', status => statuses.push(status.status));
        delete require.cache[require.resolve('../../runtime/devices/modbus')];
        driver = require('../../runtime/devices/modbus');
        const originalLoad = Module._load;
        sandbox.stub(Module, '_load').callsFake(function (request, parent) {
            if (request === 'modbus-serial' && parent.filename === require.resolve('../../runtime/devices/modbus')) {
                return function MockModbusClient() { return client; };
            }
            return originalLoad.apply(this, arguments);
        });
    });

    afterEach(() => {
        sandbox.restore();
        delete require.cache[require.resolve('../../runtime/devices/modbus')];
    });

    function createDevice(property = {}) {
        const config = {
            id: 'd_pmp', name: 'PMP_Test',
            property: { address: '192.168.151.105:502', slaveid: '0', delay: 10, ...property },
            tags: {}
        };
        const device = driver.create(config, logger, events, null, { socketPool: new Map(), socketMutex: new Map() });
        device.init(driver.ModbusTypes.TCP);
        device.load(config);
        return device;
    }

    const errorLines = () => logger.error.getCalls().map(call => String(call.args[0]));

    it('a failed connect rejects with its reason and stops the socket', async () => {
        client.connectTCP.callsFake((addr, opts, cb) => cb(new Error('TCP Connection Timed Out')));
        const device = createDevice();
        await assert.rejects(device.connect(), /TCP Connection Timed Out/);
        assert.equal(port.destroy.callCount, 1, 'the connection still being opened is stopped');
        assert.ok(errorLines().some(line => line.includes('connect failed! Error: TCP Connection Timed Out')));
        assert.deepEqual(statuses, ['connect-error']);
    });

    it('each retry after a failure really connects again', async () => {
        client.connectTCP.callsFake((addr, opts, cb) => cb(new Error('TCP Connection Timed Out')));
        const device = createDevice();
        await assert.rejects(device.connect(), /Timed Out/);
        await assert.rejects(device.connect(), /Timed Out/);
        await assert.rejects(device.connect(), /Timed Out/);
        assert.equal(client.connectTCP.callCount, 3);
    });

    it('connects with a connect timeout of at least 10 s, then sets the request timeout', async () => {
        client.connectTCP.callsFake((addr, opts, cb) => {
            assert.equal(addr, '192.168.151.105');
            assert.equal(opts.port, 502);
            client.isOpen = true;
            cb();
        });
        const device = createDevice({ timeout: 3000 });
        await device.connect();
        assert.deepEqual(client.setTimeout.getCalls().map(call => call.args[0]), [10000, 3000]);
        assert.ok(client.setTimeout.firstCall.calledBefore(client.connectTCP.firstCall));
        assert.deepEqual(statuses, ['connect-ok']);
        assert.equal(port.destroy.callCount, 0);
    });

    it('a request timeout longer than 10 s is also the connect timeout', async () => {
        client.connectTCP.callsFake((addr, opts, cb) => cb());
        await createDevice({ timeout: 15000 }).connect();
        assert.equal(client.setTimeout.firstCall.args[0], 15000);
    });

    it('a port that opened after a failed attempt is used instead of refused', async () => {
        client.isOpen = true;           // the TCP connection completed after the timeout
        const device = createDevice();
        await device.connect();
        assert.equal(client.connectTCP.callCount, 0);
        assert.deepEqual(client.setID.firstCall.args, [0]);
        assert.deepEqual(statuses, ['connect-ok']);
    });

    it('a connect while another one runs is refused with a reason', async () => {
        let finish;
        client.connectTCP.callsFake((addr, opts, cb) => { finish = cb; });
        const device = createDevice();
        const first = device.connect();
        await assert.rejects(device.connect(), /busy/);
        finish();
        await first;
    });

    it('missing connection data is a reason, not undefined', async () => {
        const device = createDevice({ address: '' });
        await assert.rejects(device.connect(), /missing connection data/);
    });

    it('a shared socket (socket reuse) is not stopped by a failed connect', async () => {
        client.linkTCP = sandbox.stub().callsFake((socket, cb) => cb(new Error('TCP port: external socket is not opened')));
        const net = require('net');
        sandbox.stub(net.Socket.prototype, 'connect').returnsThis();
        const device = createDevice({ socketReuse: 'Reuse' });
        await assert.rejects(device.connect(), /external socket/);
        assert.equal(port.destroy.callCount, 0);
    });
});
