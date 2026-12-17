'use strict';

/**
 * bSCADA: parameters of the Repeater data lines that feed a Chart or Graph (spec 028, ADR-002).
 * '@name' in the SQL of a line is compiled into the database's own bound parameter ('?N' for SQLite, '$N' for
 * PostgreSQL): a value never becomes part of the SQL text. Strings, quoted names, comments and PostgreSQL dollar
 * quotes are copied unchanged. No dependencies.
 */

const NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/;
const FULL_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const IDENT_CHAR = /[A-Za-z0-9_]/;
const DOLLAR_TAG = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/;
const MAX_DEPTH = 3;

/** end (exclusive) of a quoted part starting at i with the quote q, a doubled quote stays inside */
function _endOfQuoted(sql, i, q, backslash) {
    let j = i + 1;
    while (j < sql.length) {
        if (backslash && sql[j] === '\\') {
            j += 2;
            continue;
        }
        if (sql[j] === q) {
            if (sql[j + 1] === q) {
                j += 2;
                continue;
            }
            return j + 1;
        }
        j++;
    }
    return sql.length;
}

/**
 * Walk the SQL; onParam(name, end) is called for every parameter and returns its replacement
 * @returns the SQL with the replacements
 */
function _scan(sql, dialect, onParam) {
    const pg = dialect === 'postgres';
    const n = sql.length;
    let out = '';
    let i = 0;
    while (i < n) {
        const c = sql[i];
        const next = sql[i + 1];
        const prev = i > 0 ? sql[i - 1] : '';
        let end = -1;
        if (pg && (c === 'E' || c === 'e') && next === '\'' && !IDENT_CHAR.test(prev)) {
            end = _endOfQuoted(sql, i + 1, '\'', true);
        } else if (c === '\'' || c === '"' || (!pg && c === '`')) {
            end = _endOfQuoted(sql, i, c, false);
        } else if (!pg && c === '[') {
            const close = sql.indexOf(']', i + 1);
            end = close < 0 ? n : close + 1;
        } else if (c === '-' && next === '-') {
            const close = sql.indexOf('\n', i);
            end = close < 0 ? n : close;
        } else if (c === '/' && next === '*') {
            const close = sql.indexOf('*/', i + 2);
            end = close < 0 ? n : close + 2;
        } else if (pg && c === '$' && !IDENT_CHAR.test(prev)) {
            const tag = DOLLAR_TAG.exec(sql.slice(i, i + 130));
            if (tag) {
                const close = sql.indexOf(tag[0], i + tag[0].length);
                end = close < 0 ? n : close + tag[0].length;
            }
        } else if (c === '@') {
            if (next === '@') {
                out += '@@';
                i += 2;
                continue;
            }
            if (prev !== '@' && !IDENT_CHAR.test(prev)) {
                const name = NAME.exec(sql.slice(i + 1));
                if (name && sql[i + 1 + name[0].length] !== '@') {
                    const after = i + 1 + name[0].length;
                    out += onParam(name[0], after);
                    i = after;
                    continue;
                }
            }
        }
        if (end > i) {
            out += sql.slice(i, end);
            i = end;
            continue;
        }
        out += c;
        i++;
    }
    return out;
}

/**
 * The parameter names of the SQL, in order of first use
 */
function names(sql, dialect) {
    const list = [];
    _scan(typeof sql === 'string' ? sql : '', dialect, (name) => {
        if (!list.includes(name)) {
            list.push(name);
        }
        return '';
    });
    return list;
}

function _bindValue(value) {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value === 'number') {
        return isFinite(value) ? value : null;
    }
    if (typeof value === 'string' || typeof value === 'boolean') {
        return value;
    }
    return null;
}

/**
 * Compile the '@name' parameters of the SQL into bound parameters
 * @param {*} sql the SQL of the line
 * @param {*} values { <name>: value }, a missing name binds NULL
 * @param {*} dialect 'sqlite' | 'postgres'
 * @returns { text, params, names }
 */
function compile(sql, values, dialect) {
    sql = typeof sql === 'string' ? sql : '';
    values = values || {};
    const pg = dialect === 'postgres';
    const order = names(sql, dialect);
    const params = order.map(name => _bindValue(Object.prototype.hasOwnProperty.call(values, name) ? values[name] : null));
    const text = _scan(sql, dialect, (name, end) => {
        const index = order.indexOf(name) + 1;
        if (!pg) {
            return `?${index}`;
        }
        // PostgreSQL types a parameter where it is first used: 'IS NULL' gives no type, so that use is cast
        return /^\s+IS\b/i.test(sql.slice(end, end + 40)) ? `$${index}::${_pgType(name, params[index - 1])}` : `$${index}`;
    });
    return { text, params, names: order };
}

/** the type of a parameter cast for PostgreSQL: the period as timestamptz, else from the value */
function _pgType(name, value) {
    if (name === 'from' || name === 'to') {
        return 'timestamptz';
    }
    if (typeof value === 'number') {
        return Number.isInteger(value) ? 'bigint' : 'double precision';
    }
    if (typeof value === 'boolean') {
        return 'boolean';
    }
    return 'text';
}

/**
 * The query cut at limit rows: the database stops there (ADR-004)
 */
function wrapLimit(text, limit) {
    const inner = String(text || '').replace(/[\s;]+$/, '');
    return `SELECT * FROM (\n${inner}\n) AS q LIMIT ${Math.max(0, Math.floor(Number(limit) || 0))}`;
}

function _pad(value) {
    return String(value).padStart(2, '0');
}

/** local date-time of the server, with the UTC offset of that instant when asked */
function localDateTime(ms, withOffset) {
    const d = new Date(ms);
    let text = `${d.getFullYear()}-${_pad(d.getMonth() + 1)}-${_pad(d.getDate())} ${_pad(d.getHours())}:${_pad(d.getMinutes())}:${_pad(d.getSeconds())}`;
    if (withOffset) {
        const offset = -d.getTimezoneOffset();
        const abs = Math.abs(offset);
        text += `${offset >= 0 ? '+' : '-'}${_pad(Math.floor(abs / 60))}:${_pad(abs % 60)}`;
    }
    return text;
}

/**
 * The period values: from/to as date-times (PostgreSQL with the offset), from_ms/to_ms in milliseconds
 */
function periodValues(fromMs, toMs, dialect) {
    const from = Math.floor(Number(fromMs));
    const to = Math.floor(Number(toMs));
    if (!isFinite(from) || !isFinite(to) || from > to) {
        return {};
    }
    const pg = dialect === 'postgres';
    return { from: localDateTime(from, pg), to: localDateTime(to, pg), from_ms: from, to_ms: to };
}

function _putItem(out, name, value, depth) {
    if (!FULL_NAME.test(name)) {
        return;
    }
    if (typeof value === 'string') {
        out[name] = value;
        if (depth < MAX_DEPTH && /^\s*\{/.test(value)) {
            try {
                const object = JSON.parse(value);
                if (object && typeof object === 'object' && !Array.isArray(object)) {
                    Object.keys(object).forEach(key => _putItem(out, `${name}.${key}`, object[key], depth + 1));
                }
            } catch (err) { }
        }
    } else if ((typeof value === 'number' && isFinite(value)) || typeof value === 'boolean') {
        out[name] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value) && depth < MAX_DEPTH) {
        Object.keys(value).forEach(key => _putItem(out, `${name}.${key}`, value[key], depth + 1));
    }
}

/**
 * The item fields usable as parameters: '@name' or 'name' keys, scalar values; objects (also as JSON text)
 * flattened into 'name.sub'
 */
function itemValues(item) {
    const out = {};
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return out;
    }
    Object.keys(item).forEach(key => _putItem(out, key.startsWith('@') ? key.substring(1) : key, item[key], 0));
    return out;
}

/**
 * The URL with every '@name' replaced by its value encoded as a query value (missing: empty)
 */
function substituteUrl(url, values) {
    values = values || {};
    return String(url || '').replace(/(^|[^A-Za-z0-9_@])@([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)/g, (match, before, name) => {
        const value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : null;
        return before + encodeURIComponent(value === null || value === undefined ? '' : String(value));
    });
}

module.exports = {
    names,
    compile,
    wrapLimit,
    localDateTime,
    periodValues,
    itemValues,
    substituteUrl
};
