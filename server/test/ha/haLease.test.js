'use strict';

// TASK-001 (docs/specs/004-high-availability): roles from the lease, with an in-memory lease store that
// has the semantics of the PostgreSQL upsert and a controllable clock

const assert = require('node:assert/strict');
const haModule = require('../../runtime/ha');

function memoryStore(clock) {
    const rows = new Map();
    return {
        rows,
        failing: false,
        async claim(pid, node, seconds) {
            if (this.failing) {
                throw new Error('store down');
            }
            const row = rows.get(pid);
            if (!row || row.owner === node || row.expires < clock.now) {
                rows.set(pid, { owner: node, expires: clock.now + seconds * 1000 });
                return { owner: node, expiresAt: String(clock.now + seconds * 1000), mine: true };
            }
            return { owner: row.owner, expiresAt: String(row.expires), mine: false };
        },
        async release(node) {
            for (const [pid, row] of rows) {
                if (row.owner === node) {
                    rows.delete(pid);
                }
            }
        }
    };
}

function server(store, node, extra = {}) {
    const changes = [];
    const settings = Object.assign({ ha: { enabled: true, node, leaseSeconds: 15 }, storage: { type: 'postgres' } }, extra.settings || {});
    const ha = haModule.create({
        settings, logger: { info() {}, warn() {}, error() {} }, leaseStore: store,
        projectId: async () => 1, onChange: role => changes.push(role)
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
});
