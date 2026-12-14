/**
 * The plugins command (spec 020): list, install, remove and pack the plugins of this FUXA-B (server or
 * gateway) without starting it and without the main server. Run through scripts/plugins.js:
 *   npm run plugins -- list
 *   npm run plugins -- install <name>@<version>
 *   npm run plugins -- install --file <bundle.tgz>
 *   npm run plugins -- remove <name>
 *   npm run plugins -- pack <name> [--out <dir>]
 * It doesn't record anything in the project store: use Settings → Plugins on a server to share a plugin.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { createRuntimeService, isValidPackageSpec } = require('./npm-runtime-service');
const installErrors = require('./install-errors');

const DEFAULT_INSTALL_TIMEOUT_S = 300;

const USAGE = [
    'Usage: npm run plugins -- <command>',
    '  list                          the installed plugins, the last install errors and the bundles of the offline folder',
    '  install <name>@<version>      install a plugin (from the offline folder when it holds its bundle, else the registry)',
    '  install --file <bundle.tgz>   copy a bundle into the offline folder and install it',
    '  remove <name>                 remove a plugin of the plugin runtime',
    '  pack <name> [--out <dir>]     build the offline bundle of an installed plugin (default: the offline folder)',
    'Options: --userDir <dir> as for FUXA-B. Stop FUXA-B first: it may install plugins at the same time.',
].join('\n');

/** 'name@version' → { name, version }, null when not valid (the last @ after the first character) */
function parseSpec(text) {
    const value = String(text || '').trim();
    const at = value.lastIndexOf('@');
    if (at <= 0) {
        return null;
    }
    const name = value.slice(0, at);
    const version = value.slice(at + 1);
    return isValidPackageSpec(name, version) ? { name, version } : null;
}

/**
 * @param {string[]} argv the arguments after the script
 * @param {*} options { settings: { packageDir, plugins }, out(line), err(line), service? }
 * Resolves the exit code.
 */
async function run(argv, options) {
    const out = options.out || (line => console.log(line));
    const err = options.err || (line => console.error(line));
    const settings = options.settings || {};
    const pluginSettings = settings.plugins || {};
    const timeout = Number(pluginSettings.installTimeout);
    const timeoutMs = (Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_INSTALL_TIMEOUT_S) * 1000;
    const service = options.service || createRuntimeService({
        packageDir: settings.packageDir,
        registry: pluginSettings.registry,
        offlineDir: pluginSettings.offlineDir,
        logger: { info: out, warn: err, error: err },
    });
    const errors = installErrors.create(settings.packageDir);
    const args = Array.isArray(argv) ? argv.slice() : [];
    const command = args.shift();

    const option = function (name) {
        const index = args.indexOf(name);
        if (index < 0) {
            return undefined;
        }
        const value = args[index + 1];
        args.splice(index, 2);
        return value;
    };

    try {
        switch (command) {
            case 'list':
                _list(service, errors, out);
                return 0;
            case 'install': {
                const file = option('--file');
                if (file !== undefined) {
                    if (!file || !fs.existsSync(file)) {
                        err(`plugins: bundle file '${file || ''}' not found`);
                        return 1;
                    }
                    let result;
                    try {
                        result = await service.installFile(path.resolve(file), { timeoutMs });
                    } catch (error) {
                        err(`plugins: installing ${file} failed: ${error.message}`);
                        return 1;
                    }
                    errors.clear(result.name);
                    out(`plugins: '${result.name}@${result.version}' installed from ${file}`);
                    return 0;
                }
                const spec = parseSpec(args[0]);
                if (!spec) {
                    err(`plugins: '${args[0] || ''}' is not a valid name@version (an exact version is needed)`);
                    return 1;
                }
                try {
                    const version = await service.installPackage(spec.name, spec.version, { timeoutMs });
                    errors.clear(spec.name);
                    out(`plugins: '${spec.name}@${version}' installed`);
                    return 0;
                } catch (error) {
                    errors.set(spec.name, spec.version, error.message);
                    err(`plugins: installing '${spec.name}@${spec.version}' failed: ${error.message}`);
                    return 1;
                }
            }
            case 'remove': {
                const name = args[0];
                if (!isValidPackageSpec(name, '0')) {
                    err(`plugins: '${name || ''}' is not a valid package name`);
                    return 1;
                }
                if (!service.isRuntimeManaged(name)) {
                    err(`plugins: '${name}' is not installed in the plugin runtime`);
                    return 1;
                }
                await service.uninstallPackage(name);
                errors.clear(name);
                out(`plugins: '${name}' removed`);
                return 0;
            }
            case 'pack': {
                const outDir = option('--out');
                const name = args[0];
                if (!isValidPackageSpec(name, '0')) {
                    err(`plugins: '${name || ''}' is not a valid package name`);
                    return 1;
                }
                const file = await service.packBundle(name, outDir ? path.resolve(outDir) : undefined, { timeoutMs });
                out(`plugins: bundle ${file} (for ${process.platform}-${process.arch}, Node ABI ${process.versions.modules})`);
                return 0;
            }
            case undefined:
            case 'help':
            case '--help':
            case '-h':
                out(USAGE);
                return command ? 0 : 1;
            default:
                err(`plugins: unknown command '${command}'\n${USAGE}`);
                return 1;
        }
    } catch (error) {
        err(`plugins: ${command} failed: ${error.message}`);
        return 1;
    }
}

function _list(service, errors, out) {
    const paths = service.getPaths();
    let dependencies = {};
    try {
        dependencies = JSON.parse(fs.readFileSync(paths.runtimePackageJson, 'utf8')).dependencies || {};
    } catch {
        dependencies = {};
    }
    const installed = service.getDirectPackages ? service.getDirectPackages() : {};
    const names = Object.keys(installed).sort();
    out(`Plugins in ${paths.runtimeDir}:`);
    if (!names.length) {
        out('  (none)');
    }
    names.forEach(name => {
        const source = String(dependencies[name] || '').startsWith('file:') ? '  (bundle)' : '';
        out(`  ${name}@${installed[name]}${source}`);
    });
    const failed = errors.get();
    if (Object.keys(failed).length) {
        out('Last install errors:');
        Object.keys(failed).sort().forEach(name => {
            const item = failed[name];
            out(`  ${name}@${item.version} ${item.time}: ${item.message}`);
        });
    }
    const bundles = service.listBundles ? service.listBundles() : {};
    out(`Bundles in ${paths.offlineDir}:`);
    const files = Object.keys(bundles);
    if (!files.length) {
        out('  (none)');
    }
    files.forEach(file => {
        const item = bundles[file];
        if (item.error) {
            out(`  ${file}: unreadable (${item.error})`);
        } else {
            const platform = item.platform ? ` ${item.platform}${item.fits ? '' : ' (not for this machine)'}` : ' (no dependencies bundled)';
            out(`  ${file}: ${item.name}@${item.version}${platform}`);
        }
    });
}

module.exports = { run, parseSpec, USAGE };
