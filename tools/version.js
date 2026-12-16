#!/usr/bin/env node
'use strict';

/**
 * bSCADA version: <major.minor.patch>-<commit count>. The base comes from server/package.json
 * (any '-N' suffix dropped), the number is the commit count of the git checkout
 * (`git rev-list --count HEAD`).
 *
 *   node tools/version.js                  print the version of HEAD
 *   node tools/version.js --next           print the version of the next commit
 *   node tools/version.js --write [--next] also write it to server/ and client/ package.json
 *                                          (and server/package-lock.json)
 *
 * Without a full git checkout (no .git, e.g. a Docker build, or a shallow clone in CI) nothing
 * is written: the version already in package.json is kept and the command exits 0.
 * The client build runs it with --write --next (npm prebuild): the build is committed as the next
 * commit ("Build"), so the bundle carries the number of the commit that contains it.
 */

const fs = require('fs');
const path = require('path');
const { fromGit } = require('../server/version');

const ROOT = path.join(__dirname, '..');
const FILES = ['server/package.json', 'server/package-lock.json', 'client/package.json', 'client/package-lock.json'];

function writeVersion(version) {
    const changed = [];
    FILES.forEach(file => {
        const full = path.join(ROOT, file);
        if (!fs.existsSync(full)) {
            return;
        }
        const text = fs.readFileSync(full, 'utf8');
        const json = JSON.parse(text);
        let dirty = false;
        if (json.version !== version) {
            json.version = version;
            dirty = true;
        }
        // package-lock: the root package entry repeats the version
        if (json.packages && json.packages[''] && json.packages[''].version !== version) {
            json.packages[''].version = version;
            dirty = true;
        }
        if (dirty) {
            const eol = text.includes('\r\n') ? '\r\n' : '\n';
            const indent = (text.match(/^\{\r?\n([ \t]+)/) || [null, '  '])[1];
            fs.writeFileSync(full, JSON.stringify(json, null, indent).replace(/\n/g, eol) + eol);
            changed.push(file);
        }
    });
    return changed;
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const pkg = require(path.join(ROOT, 'server/package.json'));
    const version = fromGit(pkg.version, { next: args.includes('--next') });
    if (!version) {
        console.log(`${pkg.version} (no full git checkout: version kept)`);
        process.exit(0);
    }
    if (args.includes('--write')) {
        const changed = writeVersion(version);
        console.log(`${version}${changed.length ? ' written to ' + changed.join(', ') : ' (unchanged)'}`);
    } else {
        console.log(version);
    }
}
