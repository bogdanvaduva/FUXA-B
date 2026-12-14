/**
 * URL lines of a Repeater loaded by the server (spec 019): a line with `url_server` is fetched here,
 * from the URL saved in the project (never from the request), so the browser does not need to reach
 * the URL and the server can drop the rows a user may not read (layout navigation, spec 015).
 * The rules are the client's (client/src/app/_models/repeater.ts RepeaterUtils): GitHub file pages
 * map to the raw file, JSON items are selected by the dotted data path, CSV is parsed with the header
 * row as keys (comma, semicolon or tab). Change both together.
 */

'use strict';

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

function isServerLine(line) {
    return !!line && line.type !== 'db' && line.url_server === true;
}

function isCsv(line) {
    return String(line && line.url_data_type || '').toLowerCase() === 'csv';
}

/** The absolute http(s) URL to fetch, or null (the server loads absolute URLs only) */
function resolveUrl(url) {
    const value = String(url || '').trim();
    const github = value.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
    if (github) {
        return `https://raw.githubusercontent.com/${github[1]}/${github[2]}/${github[3]}`;
    }
    return /^https?:\/\/[^/]/i.test(value) ? value : null;
}

function selectItems(json, path) {
    const keys = String(path || '').split('.').map(key => key.trim()).filter(key => key);
    const items = keys.reduce((obj, key) => (obj === null || obj === undefined) ? undefined : obj[key], json);
    return items === undefined || items === null ? {} : items;
}

function parseCsv(text) {
    const source = String(text || '').replace(/^﻿/, '');
    const headerLine = source.split(/\r?\n/, 1)[0];
    const count = (d) => headerLine.split(d).length;
    const delimiter = [';', '\t'].reduce((best, d) => count(d) > count(best) ? d : best, ',');
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (quoted) {
            if (c === '"' && source[i + 1] === '"') {
                field += '"';
                i++;
            } else if (c === '"') {
                quoted = false;
            } else {
                field += c;
            }
        } else if (c === '"') {
            quoted = true;
        } else if (c === delimiter) {
            row.push(field);
            field = '';
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && source[i + 1] === '\n') {
                i++;
            }
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += c;
        }
    }
    if (field !== '' || row.length) {
        row.push(field);
        rows.push(row);
    }
    const lines = rows.filter(r => r.some(v => v.trim() !== ''));
    if (!lines.length) {
        return [];
    }
    const header = lines[0].map(h => h.trim());
    return lines.slice(1).map(r => header.reduce((item, key, index) => {
        item[key] = (r[index] === undefined ? '' : r[index]).trim();
        return item;
    }, {}));
}

/**
 * Fetch and parse the items of the line
 * @param {*} line Repeater data line (url, url_data_type, url_data_path)
 * @param {*} options { timeoutMs, maxBytes, fetch }
 */
async function loadItems(line, options) {
    options = options || {};
    const url = resolveUrl(line && line.url);
    if (!url) {
        throw new Error('the server loads absolute http(s) URLs only');
    }
    const doFetch = options.fetch || fetch;
    const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let text;
    try {
        const response = await doFetch(url, {
            signal: controller.signal, redirect: 'follow',
            headers: { 'Accept': isCsv(line) ? 'text/csv, text/plain, */*' : 'application/json, */*' }
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const length = Number(response.headers && response.headers.get ? response.headers.get('content-length') : 0);
        if (length > maxBytes) {
            throw new Error(`larger than ${maxBytes} bytes`);
        }
        text = await response.text();
    } catch (err) {
        if (controller.signal.aborted) {
            throw new Error(`no answer within ${timeoutMs} ms`);
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        throw new Error(`larger than ${maxBytes} bytes`);
    }
    if (isCsv(line)) {
        return parseCsv(text);
    }
    return selectItems(JSON.parse(text), line.url_data_path);
}

module.exports = {
    isServerLine: isServerLine,
    resolveUrl: resolveUrl,
    selectItems: selectItems,
    parseCsv: parseCsv,
    loadItems: loadItems
};
