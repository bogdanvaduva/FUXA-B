/**
 * Revisions of the project items (docs/specs/003-editing-together): the revision of an item is the hash of
 * its stored row, so a save based on an outdated copy can be refused. Nothing new is stored (ADR-001).
 */

'use strict';

const crypto = require('crypto');
const { TableType } = require('./storage/tables');

const REV_LENGTH = 16;

// command -> table and the field of the item that is the row name (the rule of project.setProjectData)
const COMMANDS = {
    'set-view': { table: TableType.VIEWS, key: 'id' },
    'del-view': { table: TableType.VIEWS, key: 'id', remove: true },
    'set-device': { table: TableType.DEVICES, key: 'id' },
    'del-device': { table: TableType.DEVICES, key: 'id', remove: true },
    'set-text': { table: TableType.TEXTS, key: 'id' },
    'del-text': { table: TableType.TEXTS, key: 'id', remove: true },
    'set-alarm': { table: TableType.ALARMS, key: 'name' },
    'del-alarm': { table: TableType.ALARMS, key: 'name', remove: true },
    'set-recipe': { table: TableType.RECIPES, key: 'id' },
    'del-recipe': { table: TableType.RECIPES, key: 'id', remove: true },
    'set-notification': { table: TableType.NOTIFICATIONS, key: 'id' },
    'del-notification': { table: TableType.NOTIFICATIONS, key: 'id', remove: true },
    'set-script': { table: TableType.SCRIPTS, key: 'id' },
    'del-script': { table: TableType.SCRIPTS, key: 'id', remove: true },
    'set-report': { table: TableType.REPORTS, key: 'id' },
    'del-report': { table: TableType.REPORTS, key: 'id', remove: true },
    'set-maps-location': { table: TableType.LOCATIONS, key: 'id' },
    'del-maps-location': { table: TableType.LOCATIONS, key: 'id', remove: true },
    'set-ar-marker': { table: TableType.ARMARKERS, key: 'id' },
    'del-ar-marker': { table: TableType.ARMARKERS, key: 'id', remove: true },
    // general entries: the row name is the command
    'layout': { table: TableType.GENERAL },
    'charts': { table: TableType.GENERAL },
    'graphs': { table: TableType.GENERAL },
    'languages': { table: TableType.GENERAL },
    'client-access': { table: TableType.GENERAL },
    'repeaters': { table: TableType.GENERAL },
};

/**
 * Table and row name of the item a command saves or deletes, null for an unknown command or item
 * @returns {{ table, name, remove }|null}
 */
function sectionOf(cmd, value) {
    const rule = COMMANDS[cmd];
    if (!rule) {
        return null;
    }
    const name = rule.key ? (value ? value[rule.key] : undefined) : cmd;
    if (name === undefined || name === null || name === '') {
        return null;
    }
    return { table: rule.table, name: String(name), remove: !!rule.remove };
}

function keyOf(section) {
    return `${section.table}:${section.name}`;
}

/**
 * Revision of a stored text: '' when there is no row
 */
function hash(text) {
    if (text === undefined || text === null) {
        return '';
    }
    return crypto.createHash('sha1').update(String(text)).digest('hex').substring(0, REV_LENGTH);
}

function _rowText(row) {
    if (!row) {
        return null;
    }
    return typeof row.value === 'string' ? row.value : JSON.stringify(row.value);
}

/**
 * @param {*} prjstorage the project storage (getSection)
 */
function create(prjstorage) {
    const locks = new Map();

    /**
     * Revision of the stored row of the item, '' if it doesn't exist
     */
    async function revisionOf(table, name, pid) {
        const rows = await prjstorage.getSection(table, name, pid);
        return hash(_rowText(rows && rows[0]));
    }

    /**
     * Revisions of every item of the project: { '<table>:<name>': rev }
     */
    async function allRevisions(pid) {
        const result = {};
        const tables = Object.values(TableType).filter(table => table !== TableType.DEVICESSECURITY);
        for (const table of tables) {
            const rows = await prjstorage.getSection(table, null, pid);
            (rows || []).forEach(row => {
                result[`${table}:${row.name}`] = hash(_rowText(row));
            });
        }
        return result;
    }

    /**
     * Run fn after the previous call with the same key has ended (check and write of one item); with item,
     * also holding the item lock of the store, when it has one (the other servers of a PostgreSQL store, ADR-005)
     * @param {*} item { pid, key } of the item
     */
    function withLock(key, fn, item) {
        const previous = locks.get(key) || Promise.resolve();
        const locked = (item && prjstorage.withItemLock) ? () => prjstorage.withItemLock(item.pid, item.key, fn) : fn;
        const run = previous.catch(() => {}).then(locked);
        const tail = run.catch(() => {});
        locks.set(key, tail);
        tail.then(() => {
            if (locks.get(key) === tail) {
                locks.delete(key);
            }
        });
        return run;
    }

    return { revisionOf, allRevisions, withLock };
}

module.exports = {
    create: create,
    sectionOf: sectionOf,
    keyOf: keyOf,
    hash: hash,
    COMMANDS: COMMANDS
};
