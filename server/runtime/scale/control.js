/**
 * Control plane of the scaled mode in the PostgreSQL project store (docs/specs/021-horizontal-scaling,
 * data-model §1): node registry (fuxa_nodes), shard leases with epoch (fuxa_shard_lease), shard
 * assignment of the coordinator (fuxa_shard_assignment) and the project lease (fuxa_ha_lease, spec 004).
 * Every time is the database clock. The tables are outside TableType: not project data, never copied.
 *
 * test/helpers/memory-control.js implements the same interface in memory (contract tests in
 * test/scale/control.test.js run on both).
 */

'use strict';

const NODES = 'fuxa_nodes';
const LEASES = 'fuxa_shard_lease';
const ASSIGN = 'fuxa_shard_assignment';
const PROJECT = 'fuxa_ha_lease';
const STALE_NODE_SECONDS = 3600;

/**
 * @param {*} options { settings, logger, Pool (pg.Pool, for the tests), getConnectionOptions }
 */
function create(options) {
    const Pool = options.Pool || require('pg').Pool;
    const getConnectionOptions = options.getConnectionOptions || require('../project/storage/postgres').getConnectionOptions;
    var pool = null;
    var ready = null;

    function _pool() {
        if (!pool) {
            const connection = getConnectionOptions(options.settings);
            pool = new Pool(Object.assign({}, connection.options, {
                max: 3,
                // a hung query must fail, not block: the lease timers run anyway
                connectionTimeoutMillis: 5000,
                query_timeout: 5000
            }));
            pool.on('error', err => options.logger && options.logger.warn(`scale: control connection error: ${err.message || err}`));
        }
        return pool;
    }

    function init() {
        if (!ready) {
            ready = (async () => {
                const db = _pool();
                await db.query(`CREATE TABLE IF NOT EXISTS ${NODES} (node text PRIMARY KEY, role text NOT NULL,
                    started_at timestamptz NOT NULL, last_seen timestamptz NOT NULL, projects jsonb NOT NULL,
                    settings_key text NOT NULL, health jsonb NOT NULL, gateways jsonb NOT NULL DEFAULT '[]')`);
                await db.query(`CREATE TABLE IF NOT EXISTS ${LEASES} (project_id integer NOT NULL, shard text NOT NULL,
                    owner text, expires_at timestamptz NOT NULL, epoch bigint NOT NULL DEFAULT 1, PRIMARY KEY (project_id, shard))`);
                await db.query(`CREATE TABLE IF NOT EXISTS ${ASSIGN} (project_id integer NOT NULL, shard text NOT NULL,
                    target text, weight integer NOT NULL, moved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (project_id, shard))`);
                await db.query(`CREATE TABLE IF NOT EXISTS ${PROJECT} (project_id integer PRIMARY KEY, owner text NOT NULL, expires_at timestamptz NOT NULL)`);
            })().catch(err => {
                ready = null;
                throw err;
            });
        }
        return ready;
    }

    async function _query(text, values) {
        await init();
        return _pool().query(text, values);
    }

    // ---- nodes ----

    /**
     * @param {*} row { node, role, startedAt (ms), projects, settingsKey, health, gateways }
     */
    async function heartbeat(row) {
        await _query(`INSERT INTO ${NODES} (node, role, started_at, last_seen, projects, settings_key, health, gateways)
            VALUES ($1, $2, to_timestamp($3::double precision / 1000), now(), $4, $5, $6, $7)
            ON CONFLICT (node) DO UPDATE SET role = EXCLUDED.role, last_seen = now(), projects = EXCLUDED.projects,
              settings_key = EXCLUDED.settings_key, health = EXCLUDED.health, gateways = EXCLUDED.gateways`,
        [row.node, row.role, row.startedAt, JSON.stringify(row.projects || []), row.settingsKey || '',
            JSON.stringify(row.health || {}), JSON.stringify(row.gateways || [])]);
    }

    async function removeNode(node) {
        await _query(`DELETE FROM ${NODES} WHERE node = $1`, [node]);
    }

    /**
     * Every node, alive when seen within aliveSeconds
     */
    async function nodes(aliveSeconds) {
        const result = await _query(`SELECT node, role, started_at, last_seen, projects, settings_key, health, gateways,
            last_seen > now() - make_interval(secs => $1) AS alive FROM ${NODES} ORDER BY node`, [aliveSeconds]);
        return result.rows.map(r => ({
            node: r.node, role: r.role, alive: !!r.alive,
            startedAt: new Date(r.started_at).toISOString(), lastSeen: new Date(r.last_seen).toISOString(),
            projects: r.projects || [], settingsKey: r.settings_key, health: r.health || {}, gateways: r.gateways || []
        }));
    }

    async function deleteStaleNodes() {
        await _query(`DELETE FROM ${NODES} WHERE last_seen < now() - make_interval(secs => $1)`, [STALE_NODE_SECONDS]);
    }

    // ---- shard leases ----

    /**
     * Claim a shard: succeeds when free, expired or already mine. The epoch, or null
     */
    async function claimShard(projectId, shard, node, seconds) {
        const result = await _query(`INSERT INTO ${LEASES} (project_id, shard, owner, expires_at)
            VALUES ($1, $2, $3, now() + make_interval(secs => $4))
            ON CONFLICT (project_id, shard) DO UPDATE
              SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at,
                  epoch = ${LEASES}.epoch + CASE WHEN ${LEASES}.owner IS DISTINCT FROM EXCLUDED.owner THEN 1 ELSE 0 END
              WHERE ${LEASES}.owner = EXCLUDED.owner OR ${LEASES}.owner IS NULL OR ${LEASES}.expires_at < now()
            RETURNING epoch`, [projectId, shard, node, seconds]);
        return result.rows.length ? Number(result.rows[0].epoch) : null;
    }

    /**
     * Renew every lease of node: the leases still held [{ projectId, shard, epoch }]
     */
    async function renewShards(node, seconds) {
        const result = await _query(`UPDATE ${LEASES} SET expires_at = now() + make_interval(secs => $2)
            WHERE owner = $1 AND expires_at >= now() RETURNING project_id, shard, epoch`, [node, seconds]);
        return result.rows.map(r => ({ projectId: Number(r.project_id), shard: r.shard, epoch: Number(r.epoch) }));
    }

    async function releaseShard(projectId, shard, node) {
        await _query(`UPDATE ${LEASES} SET owner = NULL, expires_at = now() WHERE project_id = $1 AND shard = $2 AND owner = $3`,
            [projectId, shard, node]);
    }

    async function shardLeases() {
        const result = await _query(`SELECT project_id, shard, owner, epoch, expires_at,
            (owner IS NOT NULL AND expires_at >= now()) AS valid FROM ${LEASES} ORDER BY project_id, shard`);
        return result.rows.map(r => ({
            projectId: Number(r.project_id), shard: r.shard, owner: r.owner, epoch: Number(r.epoch),
            expiresAt: new Date(r.expires_at).toISOString(), valid: !!r.valid
        }));
    }

    async function deleteShards(list) {
        for (const item of list || []) {
            await _query(`DELETE FROM ${LEASES} WHERE project_id = $1 AND shard = $2`, [item.projectId, item.shard]);
            await _query(`DELETE FROM ${ASSIGN} WHERE project_id = $1 AND shard = $2`, [item.projectId, item.shard]);
        }
    }

    // ---- assignment (coordinator) ----

    /**
     * [{ projectId, shard, target, weight, ageSec }]: ageSec since the last change of target
     */
    async function assignments() {
        const result = await _query(`SELECT project_id, shard, target, weight,
            extract(epoch from (now() - moved_at)) AS age FROM ${ASSIGN} ORDER BY project_id, shard`);
        return result.rows.map(r => ({
            projectId: Number(r.project_id), shard: r.shard, target: r.target, weight: Number(r.weight), ageSec: Number(r.age)
        }));
    }

    /**
     * @param {*} rows [{ projectId, shard, target, weight, moved }] (moved: target changed, moved_at = now())
     */
    async function saveAssignments(rows) {
        for (const row of rows || []) {
            await _query(`INSERT INTO ${ASSIGN} (project_id, shard, target, weight, moved_at) VALUES ($1, $2, $3, $4, now())
                ON CONFLICT (project_id, shard) DO UPDATE SET target = EXCLUDED.target, weight = EXCLUDED.weight,
                  moved_at = CASE WHEN $5 THEN now() ELSE ${ASSIGN}.moved_at END`,
            [row.projectId, row.shard, row.target || null, Math.max(1, Math.round(row.weight || 1)), !!row.moved]);
        }
    }

    // ---- project lease (alarms, scripts, scheduler of a project: one worker) ----

    async function claimProject(projectId, node, seconds) {
        const result = await _query(`INSERT INTO ${PROJECT} (project_id, owner, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))
            ON CONFLICT (project_id) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
            WHERE ${PROJECT}.owner = EXCLUDED.owner OR ${PROJECT}.expires_at < now()
            RETURNING owner, expires_at`, [projectId, node, seconds]);
        if (result.rows.length) {
            return { owner: node, mine: true, expiresAt: new Date(result.rows[0].expires_at).toISOString() };
        }
        const current = await _query(`SELECT owner, expires_at FROM ${PROJECT} WHERE project_id = $1`, [projectId]);
        const row = current.rows[0];
        return { owner: row ? row.owner : null, mine: false, expiresAt: row ? new Date(row.expires_at).toISOString() : null };
    }

    async function releaseProject(projectId, node) {
        await _query(`DELETE FROM ${PROJECT} WHERE project_id = $1 AND owner = $2`, [projectId, node]);
    }

    async function projectLeases() {
        const result = await _query(`SELECT project_id, owner, expires_at, expires_at >= now() AS valid FROM ${PROJECT} ORDER BY project_id`);
        return result.rows.map(r => ({
            projectId: Number(r.project_id), owner: r.owner, expiresAt: new Date(r.expires_at).toISOString(), valid: !!r.valid
        }));
    }

    async function close() {
        if (pool) {
            const p = pool;
            pool = null;
            ready = null;
            await p.end().catch(() => {});
        }
    }

    return {
        init, heartbeat, removeNode, nodes, deleteStaleNodes,
        claimShard, renewShards, releaseShard, shardLeases, deleteShards,
        assignments, saveAssignments,
        claimProject, releaseProject, projectLeases,
        close
    };
}

module.exports = { create, TABLES: { NODES, LEASES, ASSIGN, PROJECT } };
