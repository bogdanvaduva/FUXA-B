/**
 *  Project of the storage: several projects per FUXA in ONE store (SQLite project.fuxap.db, PostgreSQL
 *  settings.storage.postgres.schema), each a row of the `projects` table, one in use at a time
 */

'use strict';

const DEFAULT_PROJECT = 'default';
const PROJECT_NAME_REGEX = /^[A-Za-z0-9_]{1,40}$/;

/**
 * Project in use: settings.storage.project, '' for the default project (the row 'default' of `projects`)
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

// SQLite file of the store (all the projects)
const SQLITE_STORE_FILE = 'project.fuxap.db';

module.exports = {
    getProjectName: getProjectName,
    isValidProjectName: isValidProjectName,
    DEFAULT_PROJECT: DEFAULT_PROJECT,
    SQLITE_STORE_FILE: SQLITE_STORE_FILE,
};
