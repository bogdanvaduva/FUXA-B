/**
 * Key of a project item for its revision: '<table>:<name>', the rule of the server
 * (server/runtime/project/revisions.js, docs/specs/003-editing-together).
 */
const COMMANDS: { [cmd: string]: { table: string; key?: string } } = {
    'set-view': { table: 'views', key: 'id' },
    'del-view': { table: 'views', key: 'id' },
    'set-device': { table: 'devices', key: 'id' },
    'del-device': { table: 'devices', key: 'id' },
    'set-text': { table: 'texts', key: 'id' },
    'del-text': { table: 'texts', key: 'id' },
    'set-alarm': { table: 'alarms', key: 'name' },
    'del-alarm': { table: 'alarms', key: 'name' },
    'set-recipe': { table: 'recipes', key: 'id' },
    'del-recipe': { table: 'recipes', key: 'id' },
    'set-notification': { table: 'notifications', key: 'id' },
    'del-notification': { table: 'notifications', key: 'id' },
    'set-script': { table: 'scripts', key: 'id' },
    'del-script': { table: 'scripts', key: 'id' },
    'set-report': { table: 'reports', key: 'id' },
    'del-report': { table: 'reports', key: 'id' },
    'set-maps-location': { table: 'locations', key: 'id' },
    'del-maps-location': { table: 'locations', key: 'id' },
    'set-ar-marker': { table: 'arMarkers', key: 'id' },
    'del-ar-marker': { table: 'arMarkers', key: 'id' },
    'layout': { table: 'general' },
    'charts': { table: 'general' },
    'graphs': { table: 'general' },
    'languages': { table: 'general' },
    'client-access': { table: 'general' },
    'repeaters': { table: 'general' },
};

export function revisionKey(cmd: string, data: any): string | null {
    const rule = COMMANDS[cmd];
    if (!rule) {
        return null;
    }
    const name = rule.key ? data?.[rule.key] : cmd;
    if (name === undefined || name === null || name === '') {
        return null;
    }
    return `${rule.table}:${name}`;
}

export const REVISION_COMMANDS = Object.keys(COMMANDS);
