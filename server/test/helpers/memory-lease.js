'use strict';

/**
 * In-memory lease store with the semantics of runtime/ha/pg-lease (docs/specs/004-high-availability)
 * and a controllable clock: clock.now in ms.
 */
function memoryLease(clock = { now: 1000000 }) {
    const rows = new Map();
    return {
        clock,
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

module.exports = { memoryLease };
