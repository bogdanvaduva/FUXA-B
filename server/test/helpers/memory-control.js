'use strict';

/**
 * In-memory control plane with the semantics of runtime/scale/control.js (spec 021 data-model §1) and a
 * controllable clock (clock.now in ms; by default the real time). Set `failing = true` to make every call
 * reject (PostgreSQL down), or `failingFor = new Set([node])` for the calls made for one node.
 */
function memoryControl(clock) {
    clock = clock || { get now() { return Date.now(); } };
    const nodeRows = new Map();
    const leases = new Map();           // `${pid}|${shard}` -> { projectId, shard, owner, expires, epoch }
    const assign = new Map();           // `${pid}|${shard}` -> { projectId, shard, target, weight, movedAt }
    const projects = new Map();         // pid -> { owner, expires }
    const control = {
        clock,
        nodeRows, leases, assign, projects,
        failing: false,
        failingFor: new Set(),
        calls: 0,
        async init() { check(); },
        async heartbeat(row) {
            check(row.node);
            const old = nodeRows.get(row.node);
            nodeRows.set(row.node, {
                node: row.node, role: row.role, startedAt: old ? old.startedAt : row.startedAt, lastSeen: clock.now,
                projects: clone(row.projects || []), settingsKey: row.settingsKey || '', health: clone(row.health || {}),
                gateways: clone(row.gateways || [])
            });
        },
        async removeNode(node) { check(node); nodeRows.delete(node); },
        async nodes(aliveSeconds) {
            check();
            return Array.from(nodeRows.values()).sort((a, b) => a.node.localeCompare(b.node)).map(r => Object.assign({}, r, {
                alive: r.lastSeen > clock.now - aliveSeconds * 1000,
                startedAt: new Date(r.startedAt).toISOString(), lastSeen: new Date(r.lastSeen).toISOString()
            }));
        },
        async deleteStaleNodes() {
            check();
            for (const [node, r] of nodeRows) {
                if (r.lastSeen < clock.now - 3600 * 1000) {
                    nodeRows.delete(node);
                }
            }
        },
        async claimShard(projectId, shard, node, seconds) {
            check(node);
            const k = `${projectId}|${shard}`;
            const row = leases.get(k);
            if (!row) {
                leases.set(k, { projectId: Number(projectId), shard, owner: node, expires: clock.now + seconds * 1000, epoch: 1 });
                return 1;
            }
            if (row.owner === node || row.owner === null || row.expires < clock.now) {
                if (row.owner !== node) {
                    row.epoch++;
                }
                row.owner = node;
                row.expires = clock.now + seconds * 1000;
                return row.epoch;
            }
            return null;
        },
        async renewShards(node, seconds) {
            check(node);
            const held = [];
            for (const row of leases.values()) {
                if (row.owner === node && row.expires >= clock.now) {
                    row.expires = clock.now + seconds * 1000;
                    held.push({ projectId: row.projectId, shard: row.shard, epoch: row.epoch });
                }
            }
            return held;
        },
        async releaseShard(projectId, shard, node) {
            check(node);
            const row = leases.get(`${projectId}|${shard}`);
            if (row && row.owner === node) {
                row.owner = null;
                row.expires = clock.now;
            }
        },
        async shardLeases() {
            check();
            return Array.from(leases.values()).map(r => ({
                projectId: r.projectId, shard: r.shard, owner: r.owner, epoch: r.epoch,
                expiresAt: new Date(r.expires).toISOString(), valid: r.owner !== null && r.expires >= clock.now
            }));
        },
        async deleteShards(list) {
            check();
            (list || []).forEach(item => {
                leases.delete(`${item.projectId}|${item.shard}`);
                assign.delete(`${item.projectId}|${item.shard}`);
            });
        },
        async assignments() {
            check();
            return Array.from(assign.values()).map(r => ({
                projectId: r.projectId, shard: r.shard, target: r.target, weight: r.weight, ageSec: (clock.now - r.movedAt) / 1000
            }));
        },
        async saveAssignments(rows) {
            check();
            (rows || []).forEach(row => {
                const k = `${row.projectId}|${row.shard}`;
                const old = assign.get(k);
                assign.set(k, {
                    projectId: Number(row.projectId), shard: row.shard, target: row.target || null,
                    weight: Math.max(1, Math.round(row.weight || 1)),
                    movedAt: (!old || row.moved) ? clock.now : old.movedAt
                });
            });
        },
        async claimProject(projectId, node, seconds) {
            check(node);
            const row = projects.get(Number(projectId));
            if (!row || row.owner === node || row.expires < clock.now) {
                projects.set(Number(projectId), { owner: node, expires: clock.now + seconds * 1000 });
                return { owner: node, mine: true, expiresAt: new Date(clock.now + seconds * 1000).toISOString() };
            }
            return { owner: row.owner, mine: false, expiresAt: new Date(row.expires).toISOString() };
        },
        async releaseProject(projectId, node) {
            check(node);
            const row = projects.get(Number(projectId));
            if (row && row.owner === node) {
                projects.delete(Number(projectId));
            }
        },
        async projectLeases() {
            check();
            return Array.from(projects.entries()).map(([pid, r]) => ({
                projectId: pid, owner: r.owner, expiresAt: new Date(r.expires).toISOString(), valid: r.expires >= clock.now
            }));
        },
        async close() {}
    };

    function check(node) {
        control.calls++;
        if (control.failing || (node && control.failingFor.has(node))) {
            throw new Error('store down');
        }
    }
    return control;
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

module.exports = { memoryControl };
