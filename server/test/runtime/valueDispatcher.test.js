'use strict';

// TASK-002 (docs/specs/021-horizontal-scaling): value dispatcher — index, window, batch, permissions

const assert = require('node:assert/strict');
const ValueDispatcher = require('../../runtime/live/value-dispatcher');
const metricsModule = require('../../runtime/metrics');

function socket(room, vb) {
    return {
        projectRoom: room,
        connected: true,
        handshake: { query: vb ? { vb: '1' } : {} },
        received: [],
        emit(event, data) { this.received.push({ event, data }); }
    };
}

function value(id, v, ts) {
    return { id: id, value: v, timestamp: ts || 1000, quality: 'good', extra: 'not sent' };
}

describe('Value dispatcher (021 TASK-002)', () => {
    let windowMs, denied, deniedCalls, d, metrics;

    beforeEach(() => {
        windowMs = 0;
        denied = new Map();
        deniedCalls = 0;
        metrics = metricsModule.create({ eventLoop: false });
        d = ValueDispatcher.create({
            windowMs: () => windowMs,
            deniedOf: (s) => { deniedCalls++; return denied.get(s) || null; },
            logger: { error() {} },
            metrics: metrics,
            now: () => 1500
        });
    });
    afterEach(() => d.close());

    it('AC-2: sends to each socket only its subscribed tags of its room', () => {
        const a = socket('project:1');
        const b = socket('project:1');
        const other = socket('project:2');
        d.subscribe(a, ['t1', 't2']);
        d.subscribe(b, ['t3']);
        d.subscribe(other, ['t1']);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1), t2: value('t2', 2), t3: value('t3', 3), t4: value('t4', 4) } });
        assert.deepEqual(a.received, [{ event: 'device-values', data: { id: 'd1', values: [
            { id: 't1', value: 1, timestamp: 1000, quality: 'good' }, { id: 't2', value: 2, timestamp: 1000, quality: 'good' }] } }]);
        assert.deepEqual(b.received.map(m => m.data.values.map(v => v.id)), [['t3']]);
        assert.deepEqual(other.received, []);
        assert.equal(metrics.counter('values.out').total(), 3);
        assert.equal(metrics.histogram('values.delayMs').percentiles().count, 3);
    });

    it('sends the values of a driver that keeps them in an array indexed by tag id (modbus, s7, ...)', () => {
        const a = socket('project:1');
        d.subscribe(a, ['t1']);
        const varsValue = [];                   // as the drivers do: length 0, the tags are string keys
        varsValue['t1'] = value('t1', 1.65);
        varsValue['t2'] = value('t2', 2);
        d.push('project:1', undefined, { id: 'd1', values: varsValue });
        assert.deepEqual(a.received, [{ event: 'device-values', data: { id: 'd1', values: [
            { id: 't1', value: 1.65, timestamp: 1000, quality: 'good' }] } }]);
    });

    it('AC-2: does no per-socket work for tags nobody subscribed to', () => {
        const sockets = [];
        for (let i = 0; i < 50; i++) {
            const s = socket('project:1');
            d.subscribe(s, ['sub' + i]);
            sockets.push(s);
        }
        const values = {};
        for (let i = 0; i < 10000; i++) {
            values['x' + i] = value('x' + i, i);
        }
        d.push('project:1', undefined, { id: 'd1', values: values });
        assert.equal(deniedCalls, 0);
        assert.ok(sockets.every(s => s.received.length === 0));
    });

    it('sends nothing to a socket without subscription, and forgets a socket on unsubscribe', () => {
        const a = socket('project:1');
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1) } });
        assert.deepEqual(a.received, []);
        d.subscribe(a, ['t1']);
        d.unsubscribe(a);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1) } });
        assert.deepEqual(a.received, []);
        assert.equal(d.subscribedCount(), 0);
    });

    it('replaces the previous subscription', () => {
        const a = socket('project:1');
        d.subscribe(a, ['t1']);
        d.subscribe(a, ['t2', 42, null]);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1), t2: value('t2', 2) } });
        assert.deepEqual(a.received.map(m => m.data.values.map(v => v.id)), [['t2']]);
        assert.equal(d.subscribedCount(), 1);
    });

    it('AC-19: never sends a tag the socket may not read', () => {
        const a = socket('project:1');
        const b = socket('project:1');
        d.subscribe(a, ['t1', 't2']);
        d.subscribe(b, ['t1', 't2']);
        denied.set(a, new Set(['t2']));
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1), t2: value('t2', 2) } });
        assert.deepEqual(a.received.map(m => m.data.values.map(v => v.id)), [['t1']]);
        assert.deepEqual(b.received.map(m => m.data.values.map(v => v.id)), [['t1', 't2']]);
    });

    it('sends nothing to a socket whose read filter fails', () => {
        const a = socket('project:1');
        d = ValueDispatcher.create({ windowMs: 0, deniedOf: () => { throw new Error('bad'); }, logger: { error() {} } });
        d.subscribe(a, ['t1']);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1) } });
        assert.deepEqual(a.received, []);
    });

    it('AC-3: groups the window, latest value wins, one batch message for vb clients', async () => {
        windowMs = 30;
        const vb = socket('project:1', true);
        const old = socket('project:1', false);
        d.subscribe(vb, ['t1', 't2']);
        d.subscribe(old, ['t1', 't2']);
        for (let i = 1; i <= 5; i++) {
            d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', i) } });
        }
        d.push('project:1', undefined, { id: 'd2', values: { t2: value('t2', 7) } });
        assert.deepEqual(vb.received, []);                         // nothing before the end of the window
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.equal(vb.received.length, 1);
        assert.deepEqual(vb.received[0].data, { batch: [
            { id: 'd1', values: [{ id: 't1', value: 5, timestamp: 1000, quality: 'good' }] },
            { id: 'd2', values: [{ id: 't2', value: 7, timestamp: 1000, quality: 'good' }] }] });
        // an old client gets one { id, values } per device
        assert.deepEqual(old.received.map(m => m.data.id), ['d1', 'd2']);
        assert.equal(old.received[0].data.values[0].value, 5);
    });

    it('AC-3: a tag changing 50 times per second reaches a view about 10 times per second', async () => {
        windowMs = 100;
        const vb = socket('project:1', true);
        d.subscribe(vb, ['t1']);
        let i = 0;
        const timer = setInterval(() => d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', ++i) } }), 20);
        await new Promise(resolve => setTimeout(resolve, 1000));
        clearInterval(timer);
        d.flush();
        assert.ok(vb.received.length >= 7 && vb.received.length <= 13, `messages ${vb.received.length}`);
        const last = vb.received[vb.received.length - 1].data.batch[0].values[0].value;
        assert.equal(last, i);
    });

    it('AC-3: window 0 sends every change at once', () => {
        const vb = socket('project:1', true);
        d.subscribe(vb, ['t1']);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1) } });
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 2) } });
        assert.deepEqual(vb.received.map(m => m.data.values[0].value), [1, 2]);
    });

    it('skips a tag not updated since it was sent to the socket, except a forced snapshot', () => {
        const a = socket('project:1');
        d.subscribe(a, ['t1', 't2']);
        // drivers emit all the values of the device at each change: t2 is unchanged the second time
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1, 10), t2: value('t2', 2, 10) } });
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 3, 20), t2: value('t2', 2, 10) } });
        assert.deepEqual(a.received.map(m => m.data.values.map(v => v.id)), [['t1', 't2'], ['t1']]);
        // same time, other value: sent
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 4, 20) } });
        // snapshot ('get', sendLastValue): everything
        d.push('project:1', undefined, { id: 'd1', force: true, values: { t1: value('t1', 4, 20), t2: value('t2', 2, 10) } });
        assert.deepEqual(a.received.slice(2).map(m => m.data.values.map(v => v.id)), [['t1'], ['t1', 't2']]);
        // a new subscription (reconnection) gets every value again
        d.subscribe(a, ['t1', 't2']);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 4, 20), t2: value('t2', 2, 10) } });
        assert.deepEqual(a.received.slice(4).map(m => m.data.values.map(v => v.id)), [['t1', 't2']]);
    });

    it('drops the pending values of a socket that unsubscribed or disconnected', async () => {
        windowMs = 20;
        const a = socket('project:1', true);
        const b = socket('project:1', true);
        d.subscribe(a, ['t1']);
        d.subscribe(b, ['t1']);
        d.push('project:1', undefined, { id: 'd1', values: { t1: value('t1', 1) } });
        d.unsubscribe(a);
        b.connected = false;
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.deepEqual(a.received, []);
        assert.deepEqual(b.received, []);
    });
});
