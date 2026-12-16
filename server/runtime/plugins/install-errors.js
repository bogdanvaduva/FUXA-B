/**
 * The last failed installation of each plugin, kept in <packageDir>/plugin-errors.json (spec 020) so
 * that the plugins command (npm run plugins -- list) shows them while bSCADA is stopped.
 *   { <name>: { version, message, time } }
 */

'use strict';

const fs = require('fs');
const path = require('path');

const FILE_NAME = 'plugin-errors.json';

function create(packageDir) {
    const file = packageDir ? path.join(packageDir, FILE_NAME) : null;
    let errors = _read(file);

    function get() {
        return Object.assign({}, errors);
    }

    function set(name, version, message) {
        errors[name] = { version: version || '', message: String(message || ''), time: new Date().toISOString() };
        _write();
        return errors[name];
    }

    function clear(name) {
        if (errors[name]) {
            delete errors[name];
            _write();
        }
    }

    function _write() {
        if (!file) {
            return;
        }
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            const tmp = `${file}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(errors, null, 2));
            fs.renameSync(tmp, file);
        } catch {
            // the errors stay in memory
        }
    }

    return { get, set, clear, file };
}

function _read(file) {
    try {
        if (file && fs.existsSync(file)) {
            const content = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (content && typeof content === 'object' && !Array.isArray(content)) {
                return content;
            }
        }
    } catch {
        // unreadable: start empty
    }
    return {};
}

module.exports = { create, FILE_NAME };
