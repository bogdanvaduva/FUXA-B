const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createRequire } = require('module');
const os = require('os');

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

/**
 * @param {object} options { packageDir, logger, registry, offlineDir, runNpmCommand(args, { timeoutMs, cwd }) }
 *   registry: npm registry or mirror URL for installations (spec 020), '' = npm's own setting
 *   offlineDir: folder of plugin bundles (spec 020), default <packageDir>/offline, relative to packageDir
 *   allowScripts: packages whose install script npm may run (spec 029: npm 12 runs only approved ones; written
 *     in the runtime package.json "allowScripts", which other npm versions ignore)
 */
function createRuntimeService(options) {
    const logger = options.logger;
    const packageDir = path.resolve(options.packageDir);
    const runtimeDir = path.join(packageDir, 'runtime');
    const runtimePackageJson = path.join(runtimeDir, 'package.json');
    const offlineDir = path.resolve(packageDir, options.offlineDir || 'offline');
    const registry = typeof options.registry === 'string' ? options.registry.trim() : '';
    const runNpmCommand = options.runNpmCommand
        || ((args, commandOptions) => _runNpmCommand((commandOptions && commandOptions.cwd) || runtimeDir, args, commandOptions));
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
        _approveScripts();
        runtimeRequire = createRequire(runtimePackageJson);
    }

    /** the runtime package.json approves the install scripts of options.allowScripts (other entries kept) */
    function _approveScripts() {
        const names = Array.isArray(options.allowScripts) ? options.allowScripts.filter(name => typeof name === 'string' && name) : [];
        if (!names.length) {
            return;
        }
        try {
            const pkg = JSON.parse(fs.readFileSync(runtimePackageJson, 'utf8'));
            const allow = (pkg.allowScripts && typeof pkg.allowScripts === 'object' && !Array.isArray(pkg.allowScripts)) ? pkg.allowScripts : {};
            const missing = names.filter(name => allow[name] !== true);
            if (missing.length) {
                missing.forEach(name => { allow[name] = true; });
                pkg.allowScripts = allow;
                fs.writeFileSync(runtimePackageJson, JSON.stringify(pkg, null, 2));
            }
        } catch (err) {
            if (logger) {
                logger.warn(`[plugin-runtime] approving install scripts in ${runtimePackageJson}: ${err.message || err}`);
            }
        }
    }

    /** spec 029: after an install, the modules of that package loaded before are read again on the next require */
    function _forgetLoaded(name) {
        const root = path.join(runtimeDir, 'node_modules', name) + path.sep;
        Object.keys(require.cache).forEach(file => {
            if (file.startsWith(root)) {
                delete require.cache[file];
            }
        });
    }

    function getInstalledPackages() {
        return Object.assign(
            {},
            listLegacyPackages(packageDir),
            listInstalledPackages(runtimeDir)
        );
    }

    /**
     * The packages installed on purpose in the runtime (the dependencies of its package.json,
     * not their own dependencies), name → installed version (spec 018)
     */
    function getDirectPackages() {
        let dependencies = {};
        try {
            dependencies = JSON.parse(fs.readFileSync(runtimePackageJson, 'utf8')).dependencies || {};
        } catch {
            dependencies = {};
        }
        const installed = listInstalledPackages(runtimeDir);
        const result = {};
        Object.keys(dependencies).forEach((name) => {
            if (installed[name]) {
                result[name] = installed[name];
            }
        });
        return result;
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

    async function _runNpmWithRecovery(args, commandOptions) {
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                return await runNpmCommand(args, commandOptions || {});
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

    /**
     * Install name@version: from the bundle <offlineDir>/<npm pack name> when there is one (spec 020),
     * else from the registry (settings.plugins.registry when set).
     * @param {object} [installOptions] { timeoutMs }: npm is stopped at the limit (spec 018)
     */
    async function installPackage(name, version, installOptions) {
        return _enqueueNpmOperation(async () => {
            init();
            const timeoutMs = installOptions && installOptions.timeoutMs > 0 ? installOptions.timeoutMs : 0;
            const args = ['install', '--no-audit', '--no-fund', '--save-exact'];
            const bundle = version && version !== 'latest' ? path.join(offlineDir, bundleFileName(name, version)) : null;
            if (bundle && fs.existsSync(bundle)) {
                const manifest = readBundleManifest(bundle);
                if (manifest.name !== name || manifest.version !== version) {
                    throw new Error(`bundle ${path.basename(bundle)} holds '${manifest.name}@${manifest.version}', not '${name}@${version}'`);
                }
                const mismatch = checkBundlePlatform(manifest);
                if (mismatch) {
                    throw new Error(`bundle ${path.basename(bundle)} doesn't fit this machine: ${mismatch}`);
                }
                // relative: written in the runtime package.json as file:../offline/..., no spaces through cmd.exe
                const relative = path.relative(runtimeDir, bundle).split(path.sep).join('/');
                if (/\s/.test(relative)) {
                    throw new Error(`the path of the bundle folder must not contain spaces: ${relative}`);
                }
                if (manifest.fuxaBundle) {
                    // the dependencies and their built binaries are in the bundle
                    args.push('--offline', '--ignore-scripts');
                } else if (registry) {
                    args.push(`--registry=${registry}`);
                }
                args.push(relative);
                if (logger) {
                    logger.info(`[plugin-runtime] installing '${name}@${version}' from the bundle ${bundle}`);
                }
            } else {
                if (registry) {
                    args.push(`--registry=${registry}`);
                }
                args.push(version && version !== 'latest' ? `${name}@${version}` : name);
            }
            await _runNpmWithRecovery(args, { timeoutMs: timeoutMs });
            _forgetLoaded(name);
            const installed = getInstalledPackages();
            return installed[name] || version || 'latest';
        });
    }

    /**
     * Install a bundle file (spec 020): copied into the offline folder under its npm pack name, then
     * installed from there. Resolves { name, version }.
     */
    async function installFile(file, installOptions) {
        const manifest = readBundleManifest(file);
        if (!isValidPackageSpec(manifest.name, manifest.version)) {
            throw new Error(`${file} holds no valid package name and exact version`);
        }
        const target = path.join(offlineDir, bundleFileName(manifest.name, manifest.version));
        if (path.resolve(file) !== target) {
            fs.mkdirSync(offlineDir, { recursive: true });
            fs.copyFileSync(file, target);
        }
        await installPackage(manifest.name, manifest.version, installOptions);
        return { name: manifest.name, version: manifest.version };
    }

    /**
     * Build the offline bundle of a package installed here (spec 020, ADR-002): installed again in an
     * empty folder, its dependency tree moved into its own node_modules (bundleDependencies), stamped
     * with this platform and packed. Resolves the path of the bundle in outDir (default offlineDir).
     */
    async function packBundle(name, outDir, packOptions) {
        const version = listInstalledPackages(runtimeDir)[name];
        if (!version) {
            throw new Error(`'${name}' is not installed in the plugin runtime`);
        }
        const target = path.resolve(outDir || offlineDir);
        const timeoutMs = packOptions && packOptions.timeoutMs > 0 ? packOptions.timeoutMs : 0;
        const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-bundle-'));
        try {
            fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'fuxa-bundle', private: true, version: '1.0.0' }));
            const args = ['install', '--no-audit', '--no-fund', '--save-exact'];
            if (registry) {
                args.push(`--registry=${registry}`);
            }
            args.push(`${name}@${version}`);
            await runNpmCommand(args, { cwd: work, timeoutMs: timeoutMs });
            const modules = path.join(work, 'node_modules');
            const pkgDir = path.join(work, 'stage', 'package');
            fs.mkdirSync(path.dirname(pkgDir), { recursive: true });
            fs.renameSync(path.join(modules, ...name.split('/')), pkgDir);
            const nested = path.join(pkgDir, 'node_modules');
            fs.mkdirSync(nested, { recursive: true });
            const move = function (relativeName) {
                const dest = path.join(nested, ...relativeName.split('/'));
                if (fs.existsSync(dest)) {
                    // the package's own copy would hide the one the other dependencies need
                    throw new Error(`'${name}' and its dependencies need two versions of '${relativeName}': no bundle can be built`);
                }
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.renameSync(path.join(modules, ...relativeName.split('/')), dest);
            };
            _readDirEntries(modules).forEach((entry) => {
                if (entry.name.startsWith('.') || !entry.isDirectory()) {
                    return;             // .bin, .package-lock.json
                }
                if (entry.name.startsWith('@')) {
                    _readDirEntries(path.join(modules, entry.name)).forEach(scoped => move(`${entry.name}/${scoped.name}`));
                } else {
                    move(entry.name);
                }
            });
            const pkgJsonFile = path.join(pkgDir, 'package.json');
            const pkgJson = JSON.parse(fs.readFileSync(pkgJsonFile, 'utf8'));
            delete pkgJson.files;           // built binaries are packed too
            delete pkgJson.bundledDependencies;
            pkgJson.bundleDependencies = Object.keys(listInstalledPackages(nested)).sort();
            pkgJson.fuxaBundle = platformStamp();
            fs.writeFileSync(pkgJsonFile, JSON.stringify(pkgJson, null, 2));
            fs.rmSync(path.join(pkgDir, '.npmignore'), { force: true });
            await runNpmCommand(['pack', '--ignore-scripts', '--pack-destination', '.'], { cwd: pkgDir, timeoutMs: timeoutMs });
            const file = bundleFileName(name, version);
            fs.mkdirSync(target, { recursive: true });
            fs.copyFileSync(path.join(pkgDir, file), path.join(target, file));
            return path.join(target, file);
        } finally {
            fs.rmSync(work, { recursive: true, force: true });
        }
    }

    /** The package files of the offline folder: file → { name, version, platform, fits } or { error } */
    function listBundles() {
        const result = {};
        if (!fs.existsSync(offlineDir)) {
            return result;
        }
        fs.readdirSync(offlineDir).filter(file => file.endsWith('.tgz')).sort().forEach((file) => {
            try {
                const manifest = readBundleManifest(path.join(offlineDir, file));
                const stamp = manifest.fuxaBundle;
                result[file] = {
                    name: manifest.name,
                    version: manifest.version,
                    platform: stamp ? `${stamp.platform}-${stamp.arch}, Node ABI ${stamp.modules}` : '',
                    fits: !checkBundlePlatform(manifest),
                };
            } catch (err) {
                result[file] = { error: err.message };
            }
        });
        return result;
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
        getDirectPackages,
        installPackage,
        installFile,
        packBundle,
        listBundles,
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
                offlineDir,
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

function _runNpmCommand(cwd, args, options) {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? (process.env.ComSpec || 'cmd.exe') : 'npm';
    const commandArgs = isWindows ? ['/d', '/s', '/c', 'npm.cmd', ...args] : args;
    return _runCommand(command, commandArgs, cwd, options);
}

/**
 * Run a command; with options.timeoutMs the process tree is killed at the limit and the promise
 * rejects with code 'npm_runtime_timeout' (spec 018)
 */
function _runCommand(command, commandArgs, cwd, options) {
    const timeoutMs = options && options.timeoutMs > 0 ? options.timeoutMs : 0;
    return new Promise((resolve, reject) => {
        const child = spawn(command, commandArgs, {
            cwd,
            env: Object.assign({}, process.env, { npm_config_loglevel: 'warn' }),
            windowsHide: true,
        });
        let stderr = '';
        let stdout = '';
        let settled = false;
        let timer = null;
        const settle = (fn, value) => {
            if (settled) {
                return;
            }
            settled = true;
            if (timer) {
                clearTimeout(timer);
            }
            fn(value);
        };
        if (timeoutMs) {
            timer = setTimeout(() => {
                _killTree(child);
                const error = new Error(`npm ${commandArgs.includes('install') ? 'install ' : ''}timed out after ${Math.round(timeoutMs / 1000)} s`);
                error.code = 'npm_runtime_timeout';
                settle(reject, error);
            }, timeoutMs);
        }

        child.stdout.on('data', (data) => {
            stdout += data.toString();
        });
        child.stderr.on('data', (data) => {
            stderr += data.toString();
        });
        child.on('error', (err) => settle(reject, err));
        child.on('close', (code) => {
            if (code === 0) {
                settle(resolve, stdout);
                return;
            }
            const error = new Error((stderr || stdout || `npm exited with code ${code}`).trim());
            error.code = 'npm_runtime_error';
            settle(reject, error);
        });
    });
}

function _killTree(child) {
    try {
        if (process.platform === 'win32') {
            // cmd.exe runs npm: kill the whole tree, not only the shell
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
        } else {
            child.kill('SIGKILL');
        }
    } catch {
        // the process is already gone
    }
}

/** The file name npm pack gives name@version: @scope/x → scope-x-1.0.0.tgz (spec 020) */
function bundleFileName(name, version) {
    return `${String(name).replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

/** npm package name and an exact version or dist-tag (no ranges: npm runs through cmd.exe on Windows) */
function isValidPackageSpec(name, version) {
    return typeof name === 'string' && name.length <= 214
        && /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name)
        && typeof version === 'string' && /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(version);
}

/** The package.json of an npm package file (package/package.json in the tarball) */
function readBundleManifest(file) {
    const tar = require('tar');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-bundle-read-'));
    try {
        tar.x({ file: file, cwd: work, sync: true, filter: (entry) => entry === 'package/package.json' });
        const pkgJson = path.join(work, 'package', 'package.json');
        if (!fs.existsSync(pkgJson)) {
            throw new Error(`${path.basename(file)} is not an npm package file (no package/package.json)`);
        }
        return JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
    } finally {
        fs.rmSync(work, { recursive: true, force: true });
    }
}

/** This machine as a bundle stamps it: platform, CPU architecture, Node ABI */
function platformStamp() {
    return { platform: process.platform, arch: process.arch, modules: process.versions.modules, node: process.versions.node };
}

/** null when the bundle fits this machine (or has no stamp), else the reason */
function checkBundlePlatform(manifest) {
    const stamp = manifest && manifest.fuxaBundle;
    if (!stamp) {
        return null;
    }
    const here = platformStamp();
    const diff = ['platform', 'arch', 'modules']
        .filter(key => String(stamp[key]) !== String(here[key]))
        .map(key => `${key} ${stamp[key]} (here ${here[key]})`);
    return diff.length ? `built for ${diff.join(', ')}` : null;
}

module.exports = {
    createRuntimeService,
    bundleFileName,
    isValidPackageSpec,
    readBundleManifest,
    checkBundlePlatform,
    platformStamp,
    listInstalledPackages,
    listLegacyPackages,
    isRetryableFsError,
    findPackageRootInError,
    _runCommand,
};
