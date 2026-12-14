#!/usr/bin/env node
/**
 * Plugins command (spec 020): npm run plugins -- <list | install | remove | pack> ... [--userDir <dir>]
 * The folders and settings are resolved as main.js does; see runtime/plugins/cli.js.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const utils = require('../runtime/utils');
const cli = require('../runtime/plugins/cli');

const serverDir = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
let userDir = process.env.userDir || '';
const index = argv.indexOf('--userDir');
if (index >= 0) {
    userDir = argv[index + 1] || '';
    argv.splice(index, 2);
}
const rootDir = userDir ? path.resolve(userDir) : serverDir;
const workDir = userDir ? path.resolve(userDir, '_appdata') : path.resolve(process.cwd(), '_appdata');

let settings = require(path.join(serverDir, 'settings.default.js'));
const appSettings = path.join(workDir, 'settings.js');
if (fs.existsSync(appSettings)) {
    const own = require(appSettings);
    settings = own.version !== settings.version ? utils.deepMerge(settings, own) : own;
}
settings.packageDir = path.resolve(rootDir, '_pkg');

cli.run(argv, { settings }).then(code => {
    process.exitCode = code;
});
