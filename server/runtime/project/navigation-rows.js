/**
 * Rows of the Repeater data line that feeds the layout navigation (spec 010): the server drops the rows the
 * requester may not open, so a menu row is not readable through the API either (spec 015).
 * The columns are read like the client does (sidenav mapRepeaterRowsToNavItems): names are compared in
 * lower case without separators, with the same aliases.
 */

'use strict';

const ID_COLUMNS = ['id', 'itemid', 'key'];
const PARENT_COLUMNS = ['parent', 'parentid', 'parentitem'];
const PERMISSION_COLUMNS = ['permission', 'perm', 'access', 'bitmask'];
const ROLES_COLUMNS = ['permissionroles', 'roles', 'role'];
const CHILDREN_COLUMNS = ['children', 'submenu', 'items'];

function _normalize(row) {
    const cols = {};
    Object.keys(row).forEach(key => {
        const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normalized && cols[normalized] === undefined) {
            cols[normalized] = { key: key, value: row[key] };
        }
    });
    return cols;
}

function _column(cols, names) {
    for (const name of names) {
        if (cols[name] && cols[name].value !== undefined && cols[name].value !== null) {
            return cols[name];
        }
    }
    return undefined;
}

function _columnString(cols, names) {
    const col = _column(cols, names);
    return col ? String(col.value) : '';
}

/**
 * permissionRoles from an object, a JSON string of it, a role array, or a comma-separated role list
 */
function toPermissionRoles(value) {
    if (value === undefined || value === null) {
        return undefined;
    }
    let roles = value;
    if (typeof roles === 'string') {
        const text = roles.trim();
        if (!text) {
            return undefined;
        }
        roles = text;
        if (/^[{[]/.test(text)) {
            try {
                roles = JSON.parse(text);
            } catch (err) {
                roles = text;
            }
        }
    }
    if (Array.isArray(roles)) {
        return roles.length ? { show: [], enabled: roles.map(r => String(r)) } : undefined;
    }
    if (roles && typeof roles === 'object') {
        const toList = (list) => Array.isArray(list) ? list.map(r => String(r)) : undefined;
        const show = toList(roles.show);
        const enabled = toList(roles.enabled);
        return (show || enabled) ? { show: show || [], enabled: enabled || [] } : undefined;
    }
    if (typeof roles === 'string') {
        const enabled = roles.split(/[,;]/).map(r => r.trim()).filter(r => r);
        return enabled.length ? { show: [], enabled: enabled } : undefined;
    }
    return undefined;
}

/**
 * The permission context of a row, as a navigation item: { permission, permissionRoles }
 */
function permissionOf(cols) {
    const context = {};
    const permission = _column(cols, PERMISSION_COLUMNS);
    if (permission) {
        const value = Number(permission.value);
        if (Number.isFinite(value)) {
            context.permission = value;
        }
    }
    const roles = toPermissionRoles(_column(cols, ROLES_COLUMNS)?.value);
    if (roles) {
        context.permissionRoles = roles;
    }
    return context;
}

/**
 * The rows the requester may open: a row is dropped when the requester may not open it, or when one of its
 * ancestors (the `parent` column) is dropped; the nested `children` rows are filtered the same way.
 * Malformed rows (not objects) are kept: the client skips them.
 * @param {*} rows the rows of the data line (an array, or one object)
 * @param {*} isEnabled function(context) -> true if the requester may open an item with this permission context
 * @returns the rows kept, in the same order
 */
function filterRows(rows, isEnabled) {
    const single = rows && typeof rows === 'object' && !Array.isArray(rows);
    const list = Array.isArray(rows) ? rows : (single ? [rows] : []);
    const entries = list.map(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
            return { row: row, keep: true };
        }
        const cols = _normalize(row);
        const entry = {
            row: row,
            id: _columnString(cols, ID_COLUMNS),
            parentId: _columnString(cols, PARENT_COLUMNS),
            denied: !isEnabled(permissionOf(cols)),
            children: _column(cols, CHILDREN_COLUMNS)
        };
        return entry;
    });
    const byId = new Map();
    entries.forEach(entry => {
        if (entry.id && !byId.has(entry.id)) {
            byId.set(entry.id, entry);
        }
    });
    const deniedByAncestor = (entry) => {
        const visited = new Set([entry]);
        let current = entry.parentId && entry.parentId !== entry.id ? byId.get(entry.parentId) : null;
        while (current && !visited.has(current)) {
            if (current.denied) {
                return true;
            }
            visited.add(current);
            current = current.parentId && current.parentId !== current.id ? byId.get(current.parentId) : null;
        }
        return false;
    };
    const result = [];
    entries.forEach(entry => {
        if (entry.keep) {
            result.push(entry.row);
            return;
        }
        if (entry.denied || deniedByAncestor(entry)) {
            return;
        }
        if (entry.children && Array.isArray(entry.children.value)) {
            result.push({ ...entry.row, [entry.children.key]: filterRows(entry.children.value, isEnabled) });
        } else {
            result.push(entry.row);
        }
    });
    return single ? (result[0] !== undefined ? result[0] : []) : result;
}

/**
 * True if the data line (repeater id, line) feeds the layout navigation: the line the client takes for it
 * is the one named by navigation.repeaterLine, or the first line of the data set
 */
function isNavigationLine(layout, repeater, line) {
    const navigation = layout && layout.navigation;
    if (!navigation || !navigation.repeaterData || !repeater || !line || navigation.repeaterData !== repeater.id) {
        return false;
    }
    const lines = repeater.lines || [];
    const navLine = lines.find(l => l.id === navigation.repeaterLine) || lines[0];
    return navLine === line || (!!navLine && navLine.id === line.id);
}

module.exports = {
    filterRows: filterRows,
    isNavigationLine: isNavigationLine,
    permissionOf: permissionOf,
    toPermissionRoles: toPermissionRoles
};
