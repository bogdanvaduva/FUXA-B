'use strict';

/**
 * The users store is bound again on every users reload (project storage switch): the
 * previous SQLite handle must be closed, otherwise each reload leaks one (and on Windows
 * users.fuxap.db stays locked).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3');

const usrstorage = require('../../runtime/users/usrstorage');

describe('Users store: bound again', () => {
    let expect;
    let workDir;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-usr-reload-'));
    });

    afterEach(async () => {
        usrstorage.close();
        await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });

    it('closes the previous SQLite handle when init runs again', async () => {
        const settings = { workDir };
        const logger = { info() {}, warn() {}, error() {} };
        await usrstorage.init(settings, logger);
        const realClose = sqlite3.Database.prototype.close;
        let closed = 0;
        sqlite3.Database.prototype.close = function (...args) {
            closed++;
            return realClose.apply(this, args);
        };
        try {
            await usrstorage.init(settings, logger);
        } finally {
            sqlite3.Database.prototype.close = realClose;
        }
        expect(closed).to.equal(1);
        expect(await usrstorage.getUsers()).to.be.an('array');
    });
});
