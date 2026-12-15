'use strict';

// Since Angular 17 '@' followed by '{' or a block name opens a control-flow block in a template. A literal
// '@' written before an interpolation ("{{ a }}@{{ b }}") breaks the template compilation, and with the
// JIT build the whole application stops at the loading screen (spec 020 Plugins dialog, fixed 2026-12-15).
// A literal '@' must be written as &#64; or inside an expression ('@').

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

function templates(dir, list = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            templates(full, list);
        } else if (entry.name.endsWith('.html')) {
            list.push(full);
        }
    }
    return list;
}

test('no template has a literal @ before a brace (Angular control-flow syntax)', () => {
    const root = path.join(__dirname, '..', 'src', 'app');
    const found = [];
    for (const file of templates(root)) {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        lines.forEach((line, i) => {
            if (/@\{/.test(line)) {
                found.push(`${path.relative(root, file)}:${i + 1}: ${line.trim()}`);
            }
        });
    }
    assert.deepStrictEqual(found, []);
});
