'use strict';

/**
 * Version from the commit: <base>-<commit count> in a full git checkout, the package.json
 * version otherwise (Docker, shallow clone, files inside another repository).
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const version = require('../../version');

function git(cwd, args) {
    return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'].concat(args),
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

describe('version from the commit count', function () {
    let repo;

    before(function () {
        try {
            execFileSync('git', ['--version'], { stdio: 'ignore' });
        } catch (err) {
            this.skip();
        }
        repo = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-version-'));
        git(repo, ['init', '-q']);
        fs.mkdirSync(path.join(repo, 'server'));
        for (let i = 1; i <= 3; i++) {
            fs.writeFileSync(path.join(repo, 'server', 'f.txt'), String(i));
            git(repo, ['add', '-A']);
            git(repo, ['commit', '-q', '-m', `c${i}`]);
        }
    });

    after(function () {
        if (repo) {
            fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
        }
    });

    it('drops the suffix of the package.json version', function () {
        assert.strictEqual(version.baseVersion('1.3.7-3222'), '1.3.7');
        assert.strictEqual(version.baseVersion('1.4.0'), '1.4.0');
    });

    it('numbers the version with the commit count of the checkout', function () {
        assert.strictEqual(version.commitCount(repo), 3);
        assert.strictEqual(version.fromGit('1.3.7-3222', { root: repo }), '1.3.7-3');
        assert.strictEqual(version.fromGit('1.3.7-3222', { root: repo, next: true }), '1.3.7-4');
    });

    it('does not count the commits of another repository around the files', function () {
        assert.strictEqual(version.commitCount(path.join(repo, 'server')), null);
    });

    it('has no number without git (e.g. Docker): the package.json version is used', function () {
        const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-version-nogit-'));
        try {
            assert.strictEqual(version.fromGit('1.3.7-3222', { root: plain }), null);
        } finally {
            fs.rmSync(plain, { recursive: true, force: true });
        }
    });

    it('does not count a shallow clone', function () {
        const shallow = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-version-shallow-'));
        try {
            git(os.tmpdir(), ['clone', '-q', '--depth', '1', 'file://' + repo.replace(/\\/g, '/'), shallow]);
            assert.strictEqual(version.commitCount(shallow), null);
        } finally {
            fs.rmSync(shallow, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
        }
    });
});
