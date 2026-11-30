/**
 *  Project of the storage (several projects per FUXA, one store each, one in use at a time)
 */

'use strict';

const DEFAULT_PROJECT = 'default';
const PROJECT_NAME_REGEX = /^[A-Za-z0-9_]{1,40}$/;

/**
 * Project in use: settings.storage.project, '' for the default project
 * (SQLite project.fuxap.db, PostgreSQL settings.storage.postgres.schema)
 * Other projects: SQLite <workDir>/project.<name>.fuxap.db, PostgreSQL schema fuxa_<name>
 */
function getProjectName(settings) {
    const name = (settings && settings.storage && settings.storage.project) || '';
    if (!name || name === DEFAULT_PROJECT) {
        return '';
    }
    if (!PROJECT_NAME_REGEX.test(name)) {
        throw new Error(`settings.storage.project '${name}' not valid (letters, digits and _ only, max 40)`);
    }
    return name;
}

function isValidProjectName(name) {
    return typeof name === 'string' && PROJECT_NAME_REGEX.test(name);
}

/**
 * SQLite file name of a project ('' = default)
 */
function sqliteFileName(name) {
    return name ? `project.${name}.fuxap.db` : 'project.fuxap.db';
}

/**
 * PostgreSQL schema of a project ('' = default: settings.storage.postgres.schema)
 */
function postgresSchemaName(name, defaultSchema) {
    return name ? `fuxa_${name}` : (defaultSchema || '');
}

module.exports = {
    getProjectName: getProjectName,
    isValidProjectName: isValidProjectName,
    sqliteFileName: sqliteFileName,
    postgresSchemaName: postgresSchemaName,
    DEFAULT_PROJECT: DEFAULT_PROJECT,
    SQLITE_FILE_REGEX: /^project\.([A-Za-z0-9_]{1,40})\.fuxap\.db$/,
};
