/**
 *  Tables of the project storage, shared by all the backends (see interface.md)
 */

'use strict';

/**
 * Database Table
 */
const TableType = {
    GENERAL: 'general',
    DEVICES: 'devices',
    VIEWS: 'views',
    DEVICESSECURITY: 'devicesSecurity',
    TEXTS: 'texts',
    ALARMS: 'alarms',
    RECIPES: 'recipes',
    NOTIFICATIONS: 'notifications',
    SCRIPTS: 'scripts',
    REPORTS: 'reports',
    LOCATIONS: 'locations',
    ARMARKERS: 'arMarkers',
}

/**
 * Scoped tables: every row belongs to a project (has a project_id column).
 * All TableType tables except the new `projects` table itself.
 */
const ScopedTables = Object.values(TableType);

/**
 * Tables emptied by clearProject before a project save (all except devicesSecurity)
 */
const ClearableTables = Object.values(TableType).filter(table => table !== TableType.DEVICESSECURITY);

module.exports = {
    TableType: TableType,
    ScopedTables: ScopedTables,
    ClearableTables: ClearableTables,
};
