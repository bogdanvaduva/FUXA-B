'use strict';

/**
 * bSCADA version: <major.minor.patch>-<commit count>. The base is the package.json version
 * without its '-N' suffix; the number is the commit count of the git checkout. Without a full
 * checkout of bSCADA (no git, no .git as in Docker, a shallow clone) the package.json version
 * is used as it is: tools/version.js writes it there for the builds.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function baseVersion(version) {
    return String(version || '0.0.0').replace(/-.*$/, '');
}

function _git(args, cwd) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
}

function _samePath(a, b) {
    // real paths: Windows short names (BOGDAN~1) and letter case differ from what git prints
    const real = p => fs.realpathSync.native(path.resolve(p)).toLowerCase();
    return real(a) === real(b);
}

/**
 * Commit count of HEAD, or null when root is not the top of a full git checkout
 */
function commitCount(root) {
    root = root || ROOT;
    try {
        const top = _git(['rev-parse', '--show-toplevel'], root);
        if (!_samePath(top, root)) {
            return null;            // the files are inside another repository
        }
        if (_git(['rev-parse', '--is-shallow-repository'], root) === 'true') {
            return null;            // a shallow clone counts only the fetched commits
        }
        const count = parseInt(_git(['rev-list', '--count', 'HEAD'], root), 10);
        return Number.isInteger(count) && count > 0 ? count : null;
    } catch (err) {
        return null;
    }
}

/**
 * <base>-<count> for the checkout (count + 1 with options.next), or null without git
 */
function fromGit(base, options = {}) {
    const count = commitCount(options.root);
    return count === null ? null : `${baseVersion(base)}-${count + (options.next ? 1 : 0)}`;
}

/**
 * The running version: from git in a checkout, else the package.json version
 */
function current() {
    const pkg = require(path.join(__dirname, 'package.json')).version;
    return fromGit(pkg) || pkg;
}

module.exports = { baseVersion, commitCount, fromGit, current };
