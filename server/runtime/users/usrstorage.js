/**
 *  Module to manage the users in a database
 *  Table: 'users'
 *  Backend: the project storage selected by settings.storage.type ('sqlite' | 'postgres', default 'sqlite'):
 *  with PostgreSQL the users (and the roles) live in the same database as the project
 *  (tables 'users' and 'roles' of the storage schema), with SQLite in <workDir>/users.fuxap.db
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
var sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const { forEach } = require('async');
const { Pool } = require('pg');
const prjStoragePostgres = require('../project/storage/postgres');

var settings        // Application settings
var logger;         // Application logger
var db_usr;         // Database of users (SQLite backend)
var pgPool = null;          // Connection pool of the PostgreSQL users backend
var pgUsersReady = false;  // the PostgreSQL users backend is initialized
var backendType = null;     // backend in use: 'sqlite' | 'postgres'

const OIDC_INDEX_SQL = 'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc_sub ON users(oidc_sub) WHERE oidc_sub IS NOT NULL';
const USERS_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, fullname TEXT, password TEXT, groups INTEGER, info TEXT, oidc_sub TEXT)';
const ROLES_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS roles (name TEXT PRIMARY KEY, value TEXT)';
// security settings of the users of the store (PostgreSQL only, docs/specs/006-security-in-project-store)
const SECURITY_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS security_settings (name TEXT PRIMARY KEY, value TEXT)';
const SECURITY_ROW = 'security';

function _backendType() {
    return (settings && settings.storage && settings.storage.type) === 'postgres' ? 'postgres' : 'sqlite';
}

/**
 * Key of the users store of _settings: SQLite <workDir>/users.fuxap.db or the PostgreSQL database and schema
 * (a hash: it goes in the tokens)
 * @param {*} _settings
 */
function storeKey(_settings) {
    const type = (_settings && _settings.storage && _settings.storage.type) === 'postgres' ? 'postgres' : 'sqlite';
    let location;
    if (type === 'postgres') {
        const connection = prjStoragePostgres.getConnectionOptions(_settings);
        location = `postgres:${connection.options.host}:${connection.options.port}/${connection.options.database}/${connection.schema}`;
    } else {
        location = `sqlite:${path.resolve((_settings && _settings.workDir) || '', 'users.fuxap.db')}`;
    }
    return crypto.createHash('sha1').update(location).digest('hex').substring(0, 16);
}

function _getPgPool() {
    if (!pgPool) {
        const connection = prjStoragePostgres.getConnectionOptions(settings);
        pgPool = new Pool(connection.options);
        pgPool.on('error', (err) => {
            if (logger) {
                logger.error(`usrstorage.postgres pool error: ${err}`);
            }
        });
    }
    return pgPool;
}

function _ph(index) {
    // SQLite uses '?', PostgreSQL uses '$<n>'
    return backendType === 'postgres' ? `$${index}` : '?';
}

function _resolve() {
    const type = _backendType();
    if (backendType === type) {
        // backend already bound (by init/reload): don't re-run init, and never wait on the pending bind task itself
        // (_initPostgres/_initSqlite call _all/_run while binding)
        return Promise.resolve(true);
    }
    backendType = type;
    const task = (type === 'postgres') ? _initPostgres() : _initSqlite();
    return task;
}

function _bind() {
    // bind the backend of the users store in use, resolving with true if the users already exist (or the SQLite users file exists)
    return _resolve();
}

async function _initPostgres() {
    if (pgUsersReady) {
        return true;
    }
    const pool = _getPgPool();
    // the schema of the users tables may not exist yet (users are bound before the project storage)
    const schema = prjStoragePostgres.getConnectionOptions(settings).schema || '';
    // several FUXA starting together on the same schema: one at a time creates the tables
    // (same lock as the project storage, that creates the same schema)
    await prjStoragePostgres.withInitLock(pool, `schema:${schema}`, async (client) => {
        if (schema) {
            // identifier validated by prjStoragePostgres.getConnectionOptions
            await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
        }
        await client.query(USERS_TABLE_SQL);
        await client.query(ROLES_TABLE_SQL);
        await client.query(SECURITY_TABLE_SQL);
        await client.query(OIDC_INDEX_SQL);
    });
    // after the lock (it uses other connections of the pool): idempotent, only when the users table is empty
    await _migrateUsersFromSqlite();
    const users = await _all('SELECT username FROM users');
    pgUsersReady = true;
    return !!(users && users.length);
}

/**
 * Move the users of the SQLite users store (<workDir>/users.fuxap.db) to the PostgreSQL users store
 * (skipped when the PostgreSQL users store already has users: the move happens once)
 */
async function _migrateUsersFromSqlite() {
    const dbfile = path.join(settings.workDir, 'users.fuxap.db');
    if (!fs.existsSync(dbfile)) {
        return false;
    }
    const db = new sqlite3.Database(dbfile, sqlite3.OPEN_READONLY, () => { });
    db.on('error', () => { });
    try {
        const userColumns = (await _sqliteAllDb(db, 'PRAGMA table_info(users)')).map(row => row.name);
        const selected = ['username', 'fullname', 'password', 'groups', 'info'].filter(column => userColumns.includes(column));
        const users = await _sqliteAllDb(db, `SELECT ${selected.join(', ')} FROM users`);
        const roles = await _sqliteAllDb(db, 'SELECT name, value FROM roles');
        const existing = await _all('SELECT username FROM users');
        if (users && users.length && (!existing || !existing.length)) {
            const client = await _getPgPool().connect();
            try {
                for (const user of users) {
                    const oidcSub = userColumns.includes('oidc_sub') ? user.oidc_sub : null;
                    await client.query(
                        `INSERT INTO users (username, fullname, password, groups, info, oidc_sub) VALUES ($1, $2, $3, $4, $5, $6)
                         ON CONFLICT (username) DO UPDATE SET fullname = EXCLUDED.fullname, password = EXCLUDED.password, groups = EXCLUDED.groups, info = EXCLUDED.info, oidc_sub = EXCLUDED.oidc_sub`,
                        [user.username, user.fullname, user.password, user.groups, user.info, oidcSub]
                    );
                }
                for (const role of roles) {
                    await client.query('INSERT INTO roles (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value', [role.name, role.value]);
                }
            } finally {
                client.release();
            }
        }
    } finally {
        await new Promise(resolve => db.close(() => resolve()));
    }
}

function _sqliteAllDb(db, sql) {
    return new Promise((resolve, reject) => {
        db.all(sql, (err, rows) => err ? reject(err) : resolve(rows));
    });
}

async function _initSqlite() {
    return new Promise(function (resolve, reject) {
        var dbfile = path.join(settings.workDir, 'users.fuxap.db');
        var dbfileExist = fs.existsSync(dbfile);
        db_usr = new sqlite3.Database(dbfile, function (err) {
            if (err) {
                if (logger) {
                    logger.error(`usrstorage.bind failed! ${err}`);
                }
                reject(err);
            }
            if (logger) {
                logger.info(`usrstorage.connected ${dbfile} database`, true);
            }
        });
        // prepare query
        var sql = "CREATE TABLE if not exists users (username TEXT PRIMARY KEY, fullname TEXT, password TEXT, groups INTEGER, info TEXT);";
        sql += "CREATE TABLE if not exists roles (name TEXT PRIMARY KEY, value TEXT);";
        db_usr.exec(sql, function (err) {
            if (err) {
                if (logger) {
                    logger.error(`usrstorage.bind failed! ${err}`);
                }
                reject(err);
            } else {
                const columnsToAdd = [{ name: 'fullname', type: 'TEXT' },
                { name: 'info', type: 'TEXT' }];
                if (_isOidcEnabled()) {
                    // OpenID Connect identity (subject) of the user, additive
                    columnsToAdd.push({ name: 'oidc_sub', type: 'TEXT' });
                }
                _checkUpdate(columnsToAdd).then(() => {
                    return _isOidcEnabled() ? _run(OIDC_INDEX_SQL) : null;
                }).then(() => {
                    resolve(dbfileExist);
                }).catch((err) => {
                    if (err) {
                        if (logger) {
                            logger.error(`usrstorage._checkUpdate error! ${err}`);
                        }
                    }
                    resolve(dbfileExist);
                });
            }
        });
    });
}

function _isOidcEnabled() {
    return !!(settings && settings.oidc && settings.oidc.enabled === true);
}

function _checkUpdate(columnsToAdd) {
    return new Promise(function (resolve, reject) {

        const addColumn = (column, callback) => {
            const { name, type } = column;
            const addColumnQuery = `ALTER TABLE users ADD COLUMN ${name} ${type};`;

            db_usr.run(addColumnQuery, err => {
                if (err) {
                    if (!err.message.includes('duplicate column name')) {
                        if (logger) {
                            logger.error(`usrstorage._checkUpdate error! ${err}`);
                        }
                    }
                }
                callback();
            });
        };

        const addColumnsInSerie = index => {
            if (index < columnsToAdd.length) {
                addColumn(columnsToAdd[index], () => {
                    addColumnsInSerie(index + 1);
                });
            } else {
                resolve();
            }
        };
        addColumnsInSerie(0);
    });
}

function _run(sql, params = []) {
    return _resolve().then(() => {
        if (backendType === 'postgres') {
            return _getPgPool().query(sql, params).then(result => ({ changes: result.rowCount || 0 }));
        }
        return new Promise((resolve, reject) => {
            db_usr.run(sql, params, function (err) {
                if (err) {
                    reject(err);
                } else {
                    resolve({ changes: this.changes });
                }
            });
        });
    });
}

function _all(sql, params = []) {
    return _resolve().then(() => {
        if (backendType === 'postgres') {
            return _getPgPool().query(sql, params).then(result => result.rows);
        }
        return new Promise((resolve, reject) => {
            db_usr.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
        });
    });
}

/**
 * Init and bind the database resource
 * @param {*} _settings
 * @param {*} _log
 */
function init(_settings, _log) {
    settings = _settings;
    logger = _log;
    backendType = null;
    pgUsersReady = false;
    if (db_usr) {
        // bound again (users reload): close the previous SQLite handle, it would stay open
        // (file descriptor leak, and on Windows users.fuxap.db stays locked)
        const _db = db_usr;
        db_usr = null;
        _db.close(() => { });
    }
    if (pgPool) {
        // bound again: the PostgreSQL connection may be another one (other database or schema)
        const _pool = pgPool;
        pgPool = null;
        _pool.end().catch(() => { });
    }
    return _bind();
}

/**
 * Close the database
 */
function close() {
    backendType = null;
    pgUsersReady = false;
    if (_backendType() === 'postgres') {
        if (pgPool) {
            const _pool = pgPool;
            pgPool = null;
            _pool.end().catch(() => { });
        }
    } else {
        if (db_usr) {
            const _db = db_usr;
            db_usr = null;
            _db.close();
        }
    }
}

/**
 * Backend of the users store: 'sqlite' | 'postgres'
 */
function backend() {
    return _backendType();
}

/**
 * Security settings stored with the users (PostgreSQL), null when none (or SQLite: they are in mysettings.json)
 */
async function getSecurity() {
    await _resolve();
    if (backendType !== 'postgres') {
        return null;
    }
    const rows = await _all('SELECT value FROM security_settings WHERE name = $1', [SECURITY_ROW]);
    if (!rows || !rows.length || !rows[0].value) {
        return null;
    }
    try {
        return JSON.parse(rows[0].value);
    } catch (err) {
        if (logger) {
            logger.error(`usrstorage.get-security unreadable value: ${err}`);
        }
        return null;
    }
}

/**
 * Store the security settings with the users (PostgreSQL) and tell the other FUXA of the schema
 * @param {*} values
 */
async function setSecurity(values) {
    await _resolve();
    if (backendType !== 'postgres') {
        return false;
    }
    await _run('INSERT INTO security_settings (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value',
        [SECURITY_ROW, JSON.stringify(values || {})]);
    if (typeof prjStoragePostgres.notifySecurity === 'function') {
        await prjStoragePostgres.notifySecurity(_getPgPool(), prjStoragePostgres.getConnectionOptions(settings).schema || '');
    }
    return true;
}

/**
 * Set default users value in database (administrator)
 */
function setDefault() {
    const params = ['admin', 'Administrator Account', bcrypt.hashSync('123456', 10), -1];
    if (backendType === 'postgres') {
        const sql = 'INSERT INTO users (username, fullname, password, groups) VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO UPDATE SET fullname = EXCLUDED.fullname, password = EXCLUDED.password, groups = EXCLUDED.groups';
        return _run(sql, params);
    }
    const sql = 'INSERT OR REPLACE INTO users (username, fullname, password, groups) VALUES(?, ?, ?, ?)';
    return _run(sql, params);
}

/**
 * Return the Users list
 */
function getUsers(user) {
    const sql = 'SELECT username, fullname, password, groups, info FROM users' + (user && user.username ? ' WHERE username = ' + _ph(1) : '');
    const params = user && user.username ? [user.username] : [];
    return _all(sql, params);
}

/**
 * Set user value in database
 */
async function setUser(usr, fullname, pwd, groups, info) {
    await _resolve();
    const users = await _all('SELECT username FROM users' + (usr ? ' WHERE username = ' + _ph(1) : ''), usr ? [usr] : []);
    const exist = !!(users && users.length);
    let sql = '';
    let params = [];
    if (pwd) {
        const hashedPwd = bcrypt.hashSync(pwd, 10);
        if (exist) {
            sql = 'UPDATE users SET password = ' + _ph(1) + ', info = ' + _ph(2) + ', groups = ' + _ph(3) + ', fullname = ' + _ph(4) + ' WHERE username = ' + _ph(5);
            params = [hashedPwd, info, groups, fullname, usr];
        } else {
            if (backendType === 'postgres') {
                sql = 'INSERT INTO users (username, fullname, password, groups, info) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username) DO UPDATE SET fullname = EXCLUDED.fullname, password = EXCLUDED.password, groups = EXCLUDED.groups, info = EXCLUDED.info';
            } else {
                sql = 'INSERT OR REPLACE INTO users (username, fullname, password, groups, info) VALUES (?, ?, ?, ?, ?)';
            }
            params = [usr, fullname, hashedPwd, groups, info];
        }
    } else if (exist) {
        sql = 'UPDATE users SET groups = ' + _ph(1) + ', info = ' + _ph(2) + ', fullname = ' + _ph(3) + ' WHERE username = ' + _ph(4);
        params = [groups, info, fullname, usr];
    } else {
        if (backendType === 'postgres') {
            sql = 'INSERT INTO users (username, fullname, groups, info) VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO UPDATE SET fullname = EXCLUDED.fullname, groups = EXCLUDED.groups, info = EXCLUDED.info';
        } else {
            sql = 'INSERT OR REPLACE INTO users (username, fullname, groups, info) VALUES (?, ?, ?, ?)';
        }
        params = [usr, fullname, groups, info];
    }
    return _run(sql, params);
}

/**
 * Remove user from database
 */
function removeUser(usr) {
    return _run('DELETE FROM users WHERE username = ' + _ph(1), [usr]);
}

/**
 * Return the Roles list
 */
function getRoles() {
    return _all('SELECT value FROM roles');
}

/**
 * Set roles value in database
 */
async function setRoles(roles) {
    await _resolve();
    for (const role of roles) {
        const value = JSON.stringify(role);
        if (backendType === 'postgres') {
            await _getPgPool().query('INSERT INTO roles (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value', [role.id, value]);
        } else {
            await _run('INSERT OR REPLACE INTO roles (name, value) VALUES(?, ?)', [role.id, value]);
        }
    }
}

/**
 * Remove roles from database
 */
async function removeRoles(roles) {
    await _resolve();
    const roleIds = new Set(roles.map(role => role.id));
    const users = await _all('SELECT username, info FROM users');
    for (const user of users) {
        if (!user.info) {
            continue;
        }
        let info;
        try {
            info = JSON.parse(user.info);
        } catch (err) {
            if (logger) {
                logger.warn(`usrstorage.remove role skipped invalid user info for ${user.username}`);
            }
            continue;
        }
        if (!Array.isArray(info.roles)) {
            continue;
        }
        const filteredRoles = info.roles.filter(roleId => !roleIds.has(roleId));
        if (filteredRoles.length !== info.roles.length) {
            info.roles = filteredRoles;
            if (backendType === 'postgres') {
                await _getPgPool().query('UPDATE users SET info = $1 WHERE username = $2', [JSON.stringify(info), user.username]);
            } else {
                await _run('UPDATE users SET info = ? WHERE username = ?', [JSON.stringify(info), user.username]);
            }
        }
    }
    for (const role of roles) {
        if (backendType === 'postgres') {
            await _getPgPool().query('DELETE FROM roles WHERE name = $1', [role.id]);
        } else {
            await _run('DELETE FROM roles WHERE name = ?', [role.id]);
        }
    }
}

/**
 * Return the user linked to the OpenID Connect subject (or undefined)
 * @param {*} sub
 */
function getUserByOidcSub(sub) {
    return _all('SELECT username, fullname, password, groups, info FROM users WHERE oidc_sub = ' + _ph(1), [sub]).then(rows => rows[0]);
}

/**
 * Return the OpenID Connect subject linked to the user (or null)
 * @param {*} username
 */
function getOidcSub(username) {
    return _all('SELECT oidc_sub FROM users WHERE username = ' + _ph(1), [username]).then(rows => rows.length ? rows[0].oidc_sub : null);
}

/**
 * Link the OpenID Connect subject to an existing user without a link
 * Reject if the user does not exist or is already linked
 * @param {*} username
 * @param {*} sub
 */
function linkOidcSub(username, sub) {
    const sql = 'UPDATE users SET oidc_sub = ' + _ph(1) + ' WHERE username = ' + _ph(2) + ' AND oidc_sub IS NULL';
    const params = [sub, username];
    return _run(sql, params).then(result => {
        if (!result.changes) {
            return Promise.reject(new Error(`user '${username}' not found or already linked`));
        }
        return null;
    });
}

/**
 * Create a user linked to the OpenID Connect subject, without password
 * Reject if the username or the subject already exist (never replace a user)
 * @param {*} user { username, fullname, groups, info, oidcSub }
 */
function createOidcUser(user) {
    const sql = 'INSERT INTO users (username, fullname, password, groups, info, oidc_sub) VALUES(' + _ph(1) + ', ' + _ph(2) + ', NULL, ' + _ph(3) + ', ' + _ph(4) + ', ' + _ph(5) + ')';
    const params = [user.username, user.fullname, user.groups, user.info, user.oidcSub];
    return _run(sql, params);
}

/**
 * Update groups and info of a user linked to the OpenID Connect subject
 * @param {*} sub
 * @param {*} groups
 * @param {*} info
 */
function setOidcUserPermissions(sub, groups, info) {
    const sql = 'UPDATE users SET groups = ' + _ph(1) + ', info = ' + _ph(2) + ' WHERE oidc_sub = ' + _ph(3);
    const params = [groups, info, sub];
    return _run(sql, params);
}

module.exports = {
    init: init,
    close: close,
    setDefault: setDefault,
    storeKey: storeKey,
    backend: backend,
    getSecurity: getSecurity,
    setSecurity: setSecurity,
    getUsers: getUsers,
    setUser: setUser,
    removeUser: removeUser,
    getRoles: getRoles,
    setRoles: setRoles,
    removeRoles: removeRoles,
    getUserByOidcSub: getUserByOidcSub,
    getOidcSub: getOidcSub,
    linkOidcSub: linkOidcSub,
    createOidcUser: createOidcUser,
    setOidcUserPermissions: setOidcUserPermissions
};
