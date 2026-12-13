'use strict';

// TASK-001 (docs/specs/004-high-availability): roles from the lease, with an in-memory lease store that
// has the semantics of the PostgreSQL upsert and a controllable clock

const assert = require('node:assert/strict');
const haModule = require('../../runtime/ha');

const { memoryLease } = require('../helpers/memory-lease');
const memoryStore = (clock) => memoryLease(clock);

function server(store, node, extra = {}) {
    const changes = [];
    const pid = extra.pid || { value: 1 };
    const settings = Object.assign({ ha: { enabled: true, node, leaseSeconds: 15 }, storage: { type: 'postgres' } }, extra.settings || {});
    const ha = haModule.create({
        settings, logger: { info() {}, warn() {}, error() {} }, leaseStore: store,
        projectId: async () => pid.value, onChange: role => changes.push(role)
    });
    return { ha, changes };
}

describe('High availability lease (004 TASK-001)', () => {
    let clock, store, servers;

    beforeEach(() => {
        clock = { now: 1000000 };
        store = memoryStore(clock);
        servers = [];
    });

    afterEach(async () => {
        for (const s of servers) {
            await s.ha.stop();
        }
    });

    const add = (node, extra) => {
        const s = server(store, node, extra);
        servers.push(s);
        return s;
    };

    it('AC-1: with HA off the server is active and claims nothing', async () => {
        const a = add('a', { settings: { ha: { enabled: false } } });
        await a.ha.start();
        assert.equal(a.ha.role(), 'active');
        assert.equal(store.rows.size, 0);
        assert.deepEqual(a.changes, []);
    });

    it('is off with the SQLite store, even when enabled', async () => {
        const a = add('a', { settings: { storage: { type: 'sqlite' } } });
        await a.ha.start();
        assert.equal(a.ha.enabled(), false);
        assert.equal(a.ha.role(), 'active');
    });

    it('AC-2: of two servers one is active, the other standby', async () => {
        const a = add('a');
        const b = add('b');
        await a.ha.start();
        await b.ha.start();
        assert.equal(a.ha.role(), 'active');
        assert.equal(b.ha.role(), 'standby');
        assert.deepEqual(a.changes, ['active']);
        assert.deepEqual(b.changes, []);
        assert.equal(b.ha.status().owner, 'a');
    });

    it('AC-3: the standby takes over when the active one stops renewing', async () => {
        const a = add('a');
        const b = add('b');
        await a.ha.start();
        await b.ha.start();
        clock.now += 10000;
        await b.ha.claimNow();
        assert.equal(b.ha.role(), 'standby');
        clock.now += 6000;          // past the 15 s lease of a
        await b.ha.claimNow();
        assert.equal(b.ha.role(), 'active');
        assert.deepEqual(b.changes, ['active']);
        // a renews late: it sees b as owner and steps down
        await a.ha.claimNow();
        assert.equal(a.ha.role(), 'standby');
        assert.deepEqual(a.changes, ['active', 'standby']);
    });

    it('AC-4: a clean stop releases the lease, the standby takes over at its next claim', async () => {
        const a = add('a');
        const b = add('b');
        await a.ha.start();
        await b.ha.start();
        await a.ha.stop();
        assert.deepEqual(a.changes, ['active', 'standby']);
        await b.ha.claimNow();
        assert.equal(b.ha.role(), 'active');
    });

    it('steps down when the claims fail for the lease time', async () => {
        const a = add('a');
        await a.ha.start();
        store.failing = true;
        const realNow = Date.now;
        try {
            await a.ha.claimNow();
            assert.equal(a.ha.role(), 'active');        // still inside its lease
            const later = realNow() + 16000;
            Date.now = () => later;
            await a.ha.claimNow();
            assert.equal(a.ha.role(), 'standby');
        } finally {
            Date.now = realNow;
        }
    });

    it('steps down before the lease expires, so it never overlaps a standby that takes over', async () => {
        const a = add('a');
        await a.ha.start();
        store.failing = true;
        const realNow = Date.now;
        const base = realNow();
        try {
            Date.now = () => base + 9000;       // next check (5 s period) is still inside the 15 s lease
            await a.ha.claimNow();
            assert.equal(a.ha.role(), 'active');
            Date.now = () => base + 10500;      // the lease runs out before the next check
            await a.ha.claimNow();
            assert.equal(a.ha.role(), 'standby');
        } finally {
            Date.now = realNow;
        }
    });

    it('steps down while a claim hangs', async () => {
        const a = add('a');
        await a.ha.start();
        let release;
        store.claim = () => new Promise((resolve, reject) => { release = () => reject(new Error('timeout')); });
        const realNow = Date.now;
        const base = realNow();
        try {
            const hung = a.ha.claimNow();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(typeof release, 'function');   // the claim is pending
            Date.now = () => base + 11000;
            a.ha.claimNow();                    // the timer tick while the first claim still hangs
            assert.equal(a.ha.role(), 'standby');
            release();
            await hung;
        } finally {
            Date.now = realNow;
        }
    });

    it('a restart with another project takes the role of that project and releases the old lease', async () => {
        const pa = { value: 1 };
        const a = add('a', { pid: pa });
        const b = add('b', { pid: { value: 2 } });
        await a.ha.start();
        await b.ha.start();
        assert.equal(a.ha.role(), 'active');
        assert.equal(b.ha.role(), 'active');
        pa.value = 2;                           // a opens the project of b
        await a.ha.start();
        assert.equal(a.ha.role(), 'standby');
        assert.equal(store.rows.has(1), false);
        assert.equal(store.rows.get(2).owner, 'b');
    });
});
