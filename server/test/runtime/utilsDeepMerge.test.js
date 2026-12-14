'use strict';

// main.js merges settings.default.js into an outdated _appdata/settings.js with utils.deepMerge:
// the recursive call used to name a function that doesn't exist, so any nested object present in
// both files (e.g. storage) stopped the server at start with "Error loading settings file"

const utils = require('../../runtime/utils');

describe('utils.deepMerge (outdated settings)', () => {
    let expect;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    it('adds the missing defaults at every level and keeps the values already set', () => {
        const defaults = { version: 1.7, plugins: { autoInstall: true, installTimeout: 300 },
            storage: { type: 'sqlite', postgres: { host: 'localhost', port: 5432 } }, list: [1, 2] };
        const settings = { version: 1.6, storage: { type: 'postgres', postgres: { host: 'db' } }, list: [9] };
        const merged = utils.deepMerge(defaults, settings);
        expect(merged).to.equal(settings);
        expect(merged).to.deep.equal({
            version: 1.6, list: [9], plugins: { autoInstall: true, installTimeout: 300 },
            storage: { type: 'postgres', postgres: { host: 'db', port: 5432 } }
        });
    });

    it('merges the real settings.default.js into an older copy of itself', () => {
        const defaults = require('../../settings.default.js');
        const older = JSON.parse(JSON.stringify(defaults));
        older.version = 1.6;
        delete older.plugins;
        const merged = utils.deepMerge(JSON.parse(JSON.stringify(defaults)), older);
        expect(merged.plugins).to.deep.equal(defaults.plugins);
        expect(merged.version).to.equal(1.6);
    });
});
