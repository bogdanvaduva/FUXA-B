/**
 * Element visibility rules (spec 017, ADR-001): the rules of the default contract
 * (spec 008/013) applied to rule rows read from the default table or from a bound view or
 * table, on both project stores. Pure: no database, no logging.
 */
'use strict';

const DEFAULT_FN = 'fuxa_element_visible';
const DEFAULT_TABLE = 'fuxa_element_visibility';
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Session identity as the backends pass it on: { username, groups, roles } */
function normalizeIdentity(identity) {
    const username = (identity && identity.username) ? String(identity.username) : 'guest';
    const groups = identity && Number.isFinite(Number(identity.groups)) ? Math.trunc(Number(identity.groups)) : 0;
    const roles = identity && Array.isArray(identity.roles) ? identity.roles.map(role => String(role)) : [];
    return { username: username, groups: groups, roles: roles };
}

function isTrue(value) {
    return value === true || value === 1 || value === '1'
        || (typeof value === 'string' && value.toLowerCase() === 'true');
}

function isFalse(value) {
    return value === false || value === 0 || value === '0'
        || (typeof value === 'string' && value.toLowerCase() === 'false');
}

function _isAny(value) {
    return value === undefined || value === null || value === '';
}

function _groupsMatch(rowGroups, userGroups) {
    if (_isAny(rowGroups)) {
        return true;
    }
    const value = Number(rowGroups);
    if (!Number.isInteger(value)) {
        return false;
    }
    if (value === 0) {
        return true;
    }
    return userGroups > 0 && (value & userGroups) !== 0;
}

function _matches(row, identity) {
    return (_isAny(row.username) || String(row.username) === identity.username)
        && (_isAny(row.role) || identity.roles.includes(String(row.role)))
        && _groupsMatch(row.groups, identity.groups);
}

/**
 * Decide the visibility of the bound elements from rule rows: an administrator (groups -1)
 * sees all; otherwise an element is visible when a matching row grants it and no matching
 * row denies it (a deny wins). Elements without rows are not visible.
 * @returns {{ [id: string]: boolean }}
 */
function decide(rows, identity, elementIds) {
    const who = normalizeIdentity(identity);
    const result = {};
    const ids = (elementIds || []).map(id => String(id));
    if (who.groups === -1) {
        ids.forEach(id => { result[id] = true; });
        return result;
    }
    const grant = new Set();
    const deny = new Set();
    for (const row of (rows || [])) {
        if (!row || row.element_id === undefined || row.element_id === null || !_matches(row, who)) {
            continue;
        }
        if (isTrue(row.visible)) {
            grant.add(String(row.element_id));
        } else if (isFalse(row.visible)) {
            deny.add(String(row.element_id));
        }
    }
    ids.forEach(id => { result[id] = grant.has(id) && !deny.has(id); });
    return result;
}

/**
 * The bound name as an identifier: `name` or `schema.name`, each part [A-Za-z_][A-Za-z0-9_]*.
 * @returns {{ schema: string|null, name: string }|null} null when the text is not such a name
 */
function parseName(text) {
    const parts = String(text === undefined || text === null ? '' : text).trim().split('.');
    if (parts.length < 1 || parts.length > 2 || parts.some(part => !IDENTIFIER.test(part))) {
        return null;
    }
    return parts.length === 2 ? { schema: parts[0], name: parts[1] } : { schema: null, name: parts[0] };
}

module.exports = {
    DEFAULT_FN: DEFAULT_FN,
    DEFAULT_TABLE: DEFAULT_TABLE,
    normalizeIdentity: normalizeIdentity,
    isTrue: isTrue,
    isFalse: isFalse,
    decide: decide,
    parseName: parseName
};
