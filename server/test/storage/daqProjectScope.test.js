'use strict';

/**
 * Per-project DAQ history isolation (Phase 2 item 5): the SQLite DAQ file prefix and the
 * PostgreSQL DAQ table name are derived from settings.storage.project. The default project
 * keeps the historic names (backward compatible).
 */

describe('DAQ project scope', function () {
    let expect;

    before(async function () {
        expect = (await import('chai')).expect;
    });

    const scope = require('../../runtime/storage/project-scope');

    it('uses an empty prefix for the default project', function () {
        expect(scope.projectName({})).to.equal('');
        expect(scope.projectName({ storage: {} })).to.equal('');
        expect(scope.projectName({ storage: { project: 'default' } })).to.equal('');
        expect(scope.daqFilePrefix({ storage: { project: 'default' } })).to.equal('');
        expect(scope.daqFilePrefix({})).to.equal('');
    });

    it('prefixes DAQ files with the project name', function () {
        expect(scope.projectName({ storage: { project: 'line_2' } })).to.equal('line_2');
        expect(scope.daqFilePrefix({ storage: { project: 'line_2' } })).to.equal('p_line_2_');
    });

    it('ignores invalid project names (safe as a file/table name)', function () {
        expect(scope.projectName({ storage: { project: '../x' } })).to.equal('');
        expect(scope.daqFilePrefix({ storage: { project: 'a-b' } })).to.equal('');
        expect(scope.daqFilePrefix({ storage: { project: 'x'.repeat(41) } })).to.equal('');
    });
});
