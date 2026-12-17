'use strict';

/**
 * bSCADA: bound values and time limit of the read-only SQL runners (spec 028, ADR-004).
 * options = { params, timeoutMs }; without options the runners behave as before.
 */

const PG_QUERY_CANCELED = '57014';

function timeoutError(timeoutMs) {
    const err = new Error(`stopped after ${Math.round(timeoutMs / 100) / 10} s`);
    err.code = 'timeout';
    return err;
}

function _timeoutMs(options) {
    const ms = Number(options && options.timeoutMs);
    return isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
}

/**
 * db.all with the bound values and the time limit (db.interrupt) of the options
 * @returns Promise of the rows
 */
function sqliteAll(db, sql, options) {
    const params = Array.isArray(options && options.params) ? options.params : [];
    const timeoutMs = _timeoutMs(options);
    return new Promise((resolve, reject) => {
        let timedOut = false;
        const timer = timeoutMs ? setTimeout(() => {
            timedOut = true;
            try {
                db.interrupt();
            } catch (err) { }
        }, timeoutMs) : null;
        db.all(sql, params, (err, rows) => {
            if (timer) {
                clearTimeout(timer);
            }
            if (err) {
                reject((timedOut || err.code === 'SQLITE_INTERRUPT') && timeoutMs ? timeoutError(timeoutMs) : err);
            } else {
                resolve(rows);
            }
        });
    });
}

/**
 * statement_timeout of a PostgreSQL query: the smaller of the configured one and the limit of the options
 */
function pgStatementTimeout(configured, options) {
    const limit = _timeoutMs(options);
    const base = Number(configured) || 30000;
    return Math.floor(limit ? Math.min(base, limit) : base);
}

/**
 * The query config of a PostgreSQL read-only query (extended protocol: one statement)
 */
function pgQuery(sql, options) {
    const config = { text: sql, queryMode: 'extended' };
    if (Array.isArray(options && options.params) && options.params.length) {
        config.values = options.params;
    }
    return config;
}

/**
 * A PostgreSQL error of the statement_timeout as the 'timeout' error, others unchanged
 */
function pgError(err, timeoutMs) {
    if (err && err.code === PG_QUERY_CANCELED && timeoutMs) {
        return timeoutError(timeoutMs);
    }
    return err;
}

module.exports = {
    timeoutError,
    sqliteAll,
    pgStatementTimeout,
    pgQuery,
    pgError
};
