/**
 * Lease of the active server in the PostgreSQL project store (docs/specs/004-high-availability, ADR-001):
 * one row per project, claimed or renewed by one atomic upsert with the database clock.
 */

'use strict';

const TABLE = 'fuxa_ha_lease';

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
                max: 2,
                // a hung claim must fail, not block: the role check runs on every tick anyway
                connectionTimeoutMillis: 5000,
                query_timeout: 5000
            }));
            pool.on('error', err => options.logger && options.logger.warn(`ha: lease connection error: ${err.message || err}`));
        }
        return pool;
    }

    function init() {
        if (!ready) {
            ready = _pool().query(`CREATE TABLE IF NOT EXISTS ${TABLE} (project_id integer PRIMARY KEY, owner text NOT NULL, expires_at timestamptz NOT NULL)`)
                .catch(err => {
                    ready = null;
                    throw err;
                });
        }
        return ready;
    }

    /**
     * Claim or renew the lease of the project for node; the current owner if another node holds it
     * @returns {{ owner, expiresAt, mine }}
     */
    async function claim(projectId, node, seconds) {
        await init();
        const result = await _pool().query(
            `INSERT INTO ${TABLE} (project_id, owner, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))
             ON CONFLICT (project_id) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
             WHERE ${TABLE}.owner = EXCLUDED.owner OR ${TABLE}.expires_at < now()
             RETURNING owner, expires_at`, [projectId, node, seconds]);
        if (result.rows.length) {
            return { owner: result.rows[0].owner, expiresAt: new Date(result.rows[0].expires_at).toISOString(), mine: true };
        }
        const current = await get(projectId);
        return { owner: current ? current.owner : null, expiresAt: current ? current.expiresAt : null, mine: false };
    }

    async function get(projectId) {
        await init();
        const result = await _pool().query(`SELECT owner, expires_at FROM ${TABLE} WHERE project_id = $1`, [projectId]);
        return result.rows.length ? { owner: result.rows[0].owner, expiresAt: new Date(result.rows[0].expires_at).toISOString() } : null;
    }

    /**
     * Give up the leases of node (clean stop): a standby takes over at its next claim
     */
    async function release(node) {
        await init();
        await _pool().query(`DELETE FROM ${TABLE} WHERE owner = $1`, [node]);
    }

    async function close() {
        if (pool) {
            const p = pool;
            pool = null;
            ready = null;
            await p.end().catch(() => {});
        }
    }

    return { init, claim, get, release, close };
}

module.exports = { create, TABLE };
