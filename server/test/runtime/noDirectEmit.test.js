'use strict';

// docs/specs/001-project-live-updates design §2: live data reaches the clients only through
// the live channel (runtime/live), never through io.emit or a loop over all the sockets.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RUNTIME = path.join(__dirname, '../../runtime');
const LIVE = path.join(RUNTIME, 'live');
const FORBIDDEN = /io\.emit\(|io\.sockets\.sockets/;

function sources(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === 'node_modules' ? [] : sources(file);
        }
        return entry.name.endsWith('.js') ? [file] : [];
    });
}

describe('no direct socket.io broadcast outside the live channel', () => {
    it('uses io.emit and io.sockets.sockets only under runtime/live', () => {
        const offending = [];
        for (const file of sources(RUNTIME)) {
            if (file.startsWith(LIVE + path.sep)) {
                continue;
            }
            fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
                if (FORBIDDEN.test(line)) {
                    offending.push(`${path.relative(RUNTIME, file)}:${index + 1}: ${line.trim()}`);
                }
            });
        }
        assert.deepEqual(offending, []);
    });
});
