/**
 * DAQ PostgreSQL connection: its own (settings.daqstore url, database, schema, credentials) or, with
 * settings.daqstore.useProjectConnection, the connection of the project storage (settings.storage.postgres).
 * See docs/specs/005-daq-project-connection.
 */

'use strict';

const { URL } = require('url');
const prjStoragePostgres = require('../project/storage/postgres');
const { TableType, AlarmTableType } = require('../project/storage/tables');

const DAQ_POSTGRESQL = 'postgresql';
const DAQ_SQLITE = 'SQlite';

// tables of the project storage schema: the history must never be written to them
const PROJECT_TABLES = new Set(Object.values(TableType).concat(Object.values(AlarmTableType))
    .concat(['projects', 'users', 'roles', 'fuxa_ha_lease', 'security_settings'])
    .map(name => name.toLowerCase()));

/**
 * The DAQ is PostgreSQL with the option "Use the project's connection"
 */
function usesProjectConnection(settings) {
    const daqstore = settings && settings.daqstore;
    return !!(daqstore && daqstore.type === DAQ_POSTGRESQL && daqstore.useProjectConnection === true);
}

/**
 * 'off' (own connection or not PostgreSQL), 'used' (the project storage is PostgreSQL) or
 * 'fallback-sqlite' (the project storage isn't PostgreSQL: the history goes to SQLite)
 */
function status(settings) {
    if (!usesProjectConnection(settings)) {
        return 'off';
    }
    return (settings.storage && settings.storage.type === 'postgres') ? 'used' : 'fallback-sqlite';
}

/**
 * DAQ type in use (settings.daqstore.type, 'QuestDB' as 'questDB', SQLite on the fallback)
 */
function effectiveType(settings) {
    const daqstore = settings && settings.daqstore;
    if (!daqstore || !daqstore.type) {
        return DAQ_SQLITE;
    }
    if (status(settings) === 'fallback-sqlite') {
        return DAQ_SQLITE;
    }
    if (daqstore.type === 'QuestDB') {
        return 'questDB';
    }
    return daqstore.type;
}

/**
 * Connection of the DAQ PostgreSQL: { host, port, database, user, password, ssl, schema }
 */
function connection(settings) {
    if (usesProjectConnection(settings)) {
        const project = prjStoragePostgres.getConnectionOptions(settings);
        return {
            host: project.options.host,
            port: project.options.port,
            database: project.options.database,
            user: project.options.user,
            password: project.options.password,
            ssl: project.options.ssl || false,
            schema: project.schema || ''
        };
    }
    const daqstore = settings.daqstore || {};
    const parsedUrl = new URL(daqstore.url);
    const credentials = daqstore.credentials || {};
    return {
        host: parsedUrl.hostname,
        port: Number(parsedUrl.port) || 5432,
        database: daqstore.database,
        user: credentials.username,
        password: credentials.password,
        ssl: false,
        schema: daqstore.schema || ''
    };
}

/**
 * The table name is one of the project storage tables
 */
function isProjectTable(name) {
    return typeof name === 'string' && PROJECT_TABLES.has(name.trim().toLowerCase());
}

module.exports = {
    usesProjectConnection,
    status,
    effectiveType,
    connection,
    isProjectTable
};
