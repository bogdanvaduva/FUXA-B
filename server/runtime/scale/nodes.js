/**
 * Node registry of the scaled mode (docs/specs/021-horizontal-scaling, design §5.1, FR-21): every node writes
 * its row in fuxa_nodes every heartbeatMs (role, projects, settings key, health, gateways). A node is alive
 * when seen within 3 heartbeats (database clock); a clean stop deletes the row. status() is the answer of
 * GET /api/scale/status in scaled mode.
 */

'use strict';

const crypto = require('crypto');

const SECRET = /password|secret|token|key$/i;

/**
 * sha1 of the settings every node of a scaled installation must share, without the secrets
 */
function settingsKey(settings) {
    const s = settings || {};
    const shared = {
        storage: s.storage, runtimeProjects: s.runtimeProjects, daqstore: s.daqstore, daqEnabled: s.daqEnabled,
        scale: s.scale ? Object.assign({}, s.scale, { role: undefined, node: undefined }) : undefined
    };
    return crypto.createHash('sha1').update(JSON.stringify(_strip(shared))).digest('hex');
}

function _strip(value) {
    if (Array.isArray(value)) {
        return value.map(_strip);
    }
    if (value && typeof value === 'object') {
        const result = {};
        Object.keys(value).sort().forEach(k => {
            if (!SECRET.test(k) && value[k] !== undefined) {
                result[k] = _strip(value[k]);
            }
        });
        return result;
    }
    return value;
}

/**
 * @param {*} options { control, config: { node, role, heartbeatMs }, settings, logger,
 *                      info: () => ({ projects: [{ id, name }], health, gateways: [id] }) }
 */
function create(options) {
    const control = options.control;
    const cfg = options.config;
    const startedAt = Date.now();
    const key = settingsKey(options.settings);
    var timer = null;
    var failure = null;

    async function beat() {
        const info = options.info ? options.info() : {};
        try {
            await control.heartbeat({
                node: cfg.node, role: cfg.role, startedAt: startedAt, projects: info.projects || [],
                settingsKey: key, health: info.health || {}, gateways: info.gateways || []
            });
            if (failure) {
                options.logger && options.logger.info('scale: node heartbeat written again');
            }
            failure = null;
        } catch (err) {
            const message = err && err.message || String(err);
            if (failure !== message) {
                failure = message;
                options.logger && options.logger.warn(`scale: node heartbeat not written: ${message}`);
            }
        }
    }

    async function start() {
        if (timer) {
            return;
        }
        timer = setInterval(beat, cfg.heartbeatMs);
        timer.unref && timer.unref();
        await beat();
    }

    async function stop() {
        clearInterval(timer);
        timer = null;
        await control.removeNode(cfg.node).catch(() => {});
    }

    const aliveSeconds = () => 3 * cfg.heartbeatMs / 1000;

    async function alive() {
        return (await control.nodes(aliveSeconds())).filter(n => n.alive);
    }

    /**
     * { enabled, node, nodes, shards, projectLeases } (data-model §1)
     */
    async function status() {
        const [nodes, leases, assignments, projectLeases] = await Promise.all([
            control.nodes(aliveSeconds()), control.shardLeases(), control.assignments(), control.projectLeases()
        ]);
        const coordinatorLease = leases.find(l => l.shard === 'coordinator' && l.valid);
        const coordinator = coordinatorLease ? nodes.find(n => n.node === coordinatorLease.owner) : null;
        const reference = coordinator ? coordinator.settingsKey : key;
        const byKey = new Map(assignments.map(a => [`${a.projectId}|${a.shard}`, a]));
        const shards = [];
        const seen = new Set();
        leases.filter(l => l.shard !== 'coordinator').forEach(l => {
            const k = `${l.projectId}|${l.shard}`;
            seen.add(k);
            const a = byKey.get(k);
            shards.push({
                projectId: l.projectId, shard: l.shard, owner: l.valid ? l.owner : null, target: a ? a.target : null,
                epoch: l.epoch, weight: a ? a.weight : null, expiresAt: l.expiresAt
            });
        });
        assignments.filter(a => !seen.has(`${a.projectId}|${a.shard}`)).forEach(a => {
            shards.push({ projectId: a.projectId, shard: a.shard, owner: null, target: a.target, epoch: 0, weight: a.weight, expiresAt: null });
        });
        return {
            enabled: true,
            node: cfg.node,
            coordinator: coordinatorLease ? coordinatorLease.owner : null,
            nodes: nodes.map(n => Object.assign({}, n, { settingsDiffer: n.settingsKey !== reference, settingsKey: undefined })),
            shards: shards,
            projectLeases: projectLeases.map(l => ({ projectId: l.projectId, owner: l.valid ? l.owner : null, expiresAt: l.expiresAt }))
        };
    }

    return { start, stop, beat, alive, status, settingsKey: key };
}

module.exports = { create, settingsKey };
