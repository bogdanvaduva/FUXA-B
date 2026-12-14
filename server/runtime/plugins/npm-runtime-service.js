const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createRequire } = require('module');

function listInstalledPackages(baseDir) {
    const nodeModulesDir = path.basename(baseDir) === 'node_modules'
        ? baseDir
        : path.join(baseDir, 'node_modules');
    const packages = {};

    if (!fs.existsSync(nodeModulesDir)) {
        return packages;
    }

    const entries = _readDirEntries(nodeModulesDir);
    entries.forEach((entry) => {
        if (!entry.isDirectory()) {
            return;
        }
        if (entry.name.startsWith('@')) {
            const scopeDir = path.join(nodeModulesDir, entry.name);
            _readDirEntries(scopeDir).forEach((scopedEntry) => {
                if (!scopedEntry.isDirectory()) {
                    return;
                }
                _readPackageInfo(path.join(scopeDir, scopedEntry.name), packages);
            });
            return;
        }
        _readPackageInfo(path.join(nodeModulesDir, entry.name), packages);
    });

    return packages;
}

function listLegacyPackages(packageDir) {
    const packages = {};
    if (!fs.existsSync(packageDir)) {
        return packages;
    }
    const entries = _readDirEntries(packageDir);
    entries.forEach((entry) => {
        if (!entry.isDirectory() || entry.name === 'runtime') {
            return;
        }
        if (entry.name.startsWith('@')) {
            const scopeDir = path.join(packageDir, entry.name);
            _readDirEntries(scopeDir).forEach((scopedEntry) => {
                if (!scopedEntry.isDirectory()) {
                    return;
                }
                _readPackageInfo(path.join(scopeDir, scopedEntry.name), packages);
            });
            return;
        }
        _readPackageInfo(path.join(packageDir, entry.name), packages);
    });
    return packages;
}

// npm rewrites node_modules while an install runs, so a scan may find a
// directory gone between the exists check and the read: return what is
// readable instead of throwing (the installed list is best-effort).
function _readDirEntries(dir) {
    try {
        return fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return [];
    }
}

// Filesystem errors npm hits when it rewrites the tree but a directory is
// not in the state it expected (ENOTEMPTY on rmdir of a package folder such
// as moment/locale, on the container overlay filesystem or after a server
// stop interrupted an install). The tree is left half-deleted, so every
// following install fails the same way until the incomplete package npm
// points at is removed and the command retried.
function isRetryableFsError(err) {
    const message = (err && err.message) || String(err || '');
    return /\b(ENOTEMPTY|EBUSY|EPERM|EACCES|ENOTDIR)\b/.test(message);
}

function findPackageRootInError(message, runtimeDir) {
    if (!message || !runtimeDir) {
        return null;
    }
    const quoted = message.match(/'([^']*node_modules[^']*)'|"([^"]*node_modules[^"]*)"/);
    const token = quoted ? (quoted[1] || quoted[2]) : (message.match(/\S*node_modules\S*/) || [])[0];
    if (!token) {
        return null;
    }
    const parts = token.split(/[\\/]+/).filter(Boolean);
    let index = -1;
    for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i] === 'node_modules') {
            index = i;
            break;
        }
    }
    if (index < 0) {
        return null;
    }
    // a package folder (node_modules/<name> or node_modules/@scope/<name>), never
    // node_modules itself or a whole scope
    const name = parts[index + 1];
    if (!name || (name.startsWith('@') && !parts[index + 2])) {
        return null;
    }
    const end = index + (name.startsWith('@') ? 3 : 2);
    // rebuild from the segments: a Windows drive ('C:') is the first segment, a POSIX
    // absolute path lost its leading separator in the split
    let rootPath = parts.slice(0, end).join(path.sep);
    if (/^[a-zA-Z]:$/.test(parts[0])) {
        rootPath = parts[0] + path.sep + parts.slice(1, end).join(path.sep);
    } else if (/^[\\/]/.test(token)) {
        rootPath = path.sep + rootPath;
    }
    const resolvedRoot = path.resolve(rootPath);
    const resolvedRuntime = path.resolve(runtimeDir);
    if (resolvedRoot !== resolvedRuntime && !resolvedRoot.startsWith(resolvedRuntime + path.sep)) {
        return null;
    }
    return resolvedRoot;
}

function createRuntimeService(options) {
    const logger = options.logger;
    const packageDir = path.resolve(options.packageDir);
    const runtimeDir = path.join(packageDir, 'runtime');
    const runtimePackageJson = path.join(runtimeDir, 'package.json');
    const runNpmCommand = options.runNpmCommand || ((args) => _runNpmCommand(runtimeDir, args));
    let runtimeRequire = null;
    let npmQueue = Promise.resolve();

    function init() {
        fs.mkdirSync(packageDir, { recursive: true });
        fs.mkdirSync(runtimeDir, { recursive: true });
        if (!fs.existsSync(runtimePackageJson)) {
            fs.writeFileSync(runtimePackageJson, JSON.stringify({
                name: 'fuxa-plugin-runtime',
                private: true,
                version: '1.0.0',
                description: 'FUXA isolated runtime for dynamic npm packages',
            }, null, 2));
        }
        runtimeRequire = createRequire(runtimePackageJson);
    }

    function getInstalledPackages() {
        return Object.assign(
            {},
            listLegacyPackages(packageDir),
            listInstalledPackages(runtimeDir)
        );
    }

    function isRuntimeManaged(name) {
        return !!listInstalledPackages(runtimeDir)[name];
    }

    // Two npm processes rewriting the same node_modules at once corrupt each
    // other's tree (ENOTEMPTY and friends), so installs and uninstalls run
    // one after the other.
    function _enqueueNpmOperation(operation) {
        const task = npmQueue.then(operation, operation);
        npmQueue = task.then(() => undefined, () => undefined);
        return task;
    }

    async function _runNpmWithRecovery(args) {
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                return await runNpmCommand(args);
            } catch (err) {
                if (attempt === maxAttempts || !isRetryableFsError(err)) {
                    if (logger) {
                        logger.error(`[plugin-runtime] npm ${args[0]} failed: ${err.message}`);
                    }
                    throw err;
                }
                const removed = _removeIncompletePackage(err);
                if (logger) {
                    const logWarn = (logger.warn || logger.error).bind(logger);
                    logWarn(`[plugin-runtime] npm ${args[0]} failed with a transient filesystem error, retrying (attempt ${attempt + 1}/${maxAttempts})${removed ? ` after removing ${removed}` : ''}: ${err.message}`);
                }
            }
        }
    }

    // Remove only the package npm names in the error, inside the runtime tree. Without one
    // (e.g. EACCES on the npm cache) the command is retried as is: removing the whole
    // node_modules would delete every installed plugin if the retries fail too.
    function _removeIncompletePackage(err) {
        const target = findPackageRootInError(err && err.message, runtimeDir);
        if (!target) {
            return null;
        }
        try {
            fs.rmSync(target, { recursive: true, force: true });
            return target;
        } catch {
            return null;
        }
    }

    async function installPackage(name, version) {
        return _enqueueNpmOperation(async () => {
            init();
            const spec = version && version !== 'latest' ? `${name}@${version}` : name;
            await _runNpmWithRecovery(['install', '--no-audit', '--no-fund', '--save-exact', spec]);
            const installed = getInstalledPackages();
            return installed[name] || version || 'latest';
        });
    }

    async function uninstallPackage(name) {
        return _enqueueNpmOperation(async () => {
            init();
            await _runNpmWithRecovery(['uninstall', '--no-audit', '--no-fund', name]);
        });
    }

    function requirePackage(name) {
        init();
        try {
            return runtimeRequire(name);
        } catch (runtimeErr) {
            const legacyPackageJson = _resolveLegacyPackageJson(packageDir, name);
            if (legacyPackageJson) {
                return createRequire(legacyPackageJson)(name);
            }
            try {
                return require(name);
            } catch {
                throw runtimeErr;
            }
        }
    }

    function resolvePackage(name) {
        init();
        try {
            return runtimeRequire.resolve(name);
        } catch (runtimeErr) {
            const legacyPackageJson = _resolveLegacyPackageJson(packageDir, name);
            if (legacyPackageJson) {
                return createRequire(legacyPackageJson).resolve(name);
            }
            return require.resolve(name);
        }
    }

    function resolvePackageJson(name) {
        init();
        const runtimePackages = listInstalledPackages(runtimeDir);
        if (runtimePackages[name]) {
            return runtimeRequire.resolve(path.posix.join(name, 'package.json'));
        }
        const legacyPackageJson = _resolveLegacyPackageJson(packageDir, name);
        if (legacyPackageJson) {
            return legacyPackageJson;
        }
        return require.resolve(path.posix.join(name, 'package.json'));
    }

    init();

    return {
        init,
        getInstalledPackages,
        installPackage,
        uninstallPackage,
        require: requirePackage,
        resolve: resolvePackage,
        resolvePackageJson,
        isRuntimeManaged,
        getPaths() {
            return {
                packageDir,
                runtimeDir,
                runtimePackageJson,
            };
        },
    };
}

function _readPackageInfo(packageRoot, packages) {
    const packageJson = path.join(packageRoot, 'package.json');
    if (!fs.existsSync(packageJson)) {
        return;
    }
    try {
        const content = JSON.parse(fs.readFileSync(packageJson, 'utf8'));
        if (content && content.name && content.version) {
            packages[content.name] = content.version;
        }
    } catch {
    }
}

function _resolveLegacyPackageJson(packageDir, packageName) {
    const packageJson = path.join(packageDir, packageName, 'package.json');
    return fs.existsSync(packageJson) ? packageJson : null;
}

function _runNpmCommand(cwd, args) {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? (process.env.ComSpec || 'cmd.exe') : 'npm';
    const commandArgs = isWindows ? ['/d', '/s', '/c', 'npm.cmd', ...args] : args;
    return new Promise((resolve, reject) => {
        const child = spawn(command, commandArgs, {
            cwd,
            env: Object.assign({}, process.env, { npm_config_loglevel: 'warn' }),
            windowsHide: true,
        });
        let stderr = '';
        let stdout = '';

        child.stdout.on('data', (data) => {
            stdout += data.toString();
        });
        child.stderr.on('data', (data) => {
            stderr += data.toString();
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) {
                resolve(stdout);
                return;
            }
            const error = new Error((stderr || stdout || `npm exited with code ${code}`).trim());
            error.code = 'npm_runtime_error';
            reject(error);
        });
    });
}

module.exports = {
    createRuntimeService,
    listInstalledPackages,
    listLegacyPackages,
    isRetryableFsError,
    findPackageRootInError,
};
