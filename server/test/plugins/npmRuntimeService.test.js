const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    createRuntimeService,
    listInstalledPackages,
    listLegacyPackages,
    isRetryableFsError,
    findPackageRootInError,
    _runCommand,
} = require('../../runtime/plugins/npm-runtime-service');

describe('npm runtime service', () => {
    let tempDir;

    before(async () => {
        const chai = await import('chai');
        global.expect = chai.expect;
    });

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-plugin-runtime-'));
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('lists scoped packages from node_modules', () => {
        const moduleDir = path.join(tempDir, 'node_modules', '@scope', 'example');
        fs.mkdirSync(moduleDir, { recursive: true });
        fs.writeFileSync(path.join(moduleDir, 'package.json'), JSON.stringify({
            name: '@scope/example',
            version: '1.2.3',
        }));

        const installed = listInstalledPackages(tempDir);
        expect(installed['@scope/example']).to.equal('1.2.3');
    });

    it('lists legacy scoped packages directly under _pkg', () => {
        const packageDir = path.join(tempDir, '@scope', 'legacy');
        fs.mkdirSync(packageDir, { recursive: true });
        fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({
            name: '@scope/legacy',
            version: '4.5.6',
        }));

        const installed = listLegacyPackages(tempDir);
        expect(installed['@scope/legacy']).to.equal('4.5.6');
    });

    it('creates an isolated runtime workspace', () => {
        const service = createRuntimeService({ packageDir: tempDir });
        const paths = service.getPaths();

        expect(fs.existsSync(paths.runtimeDir)).to.equal(true);
        expect(fs.existsSync(paths.runtimePackageJson)).to.equal(true);
    });

    it('recognizes the transient filesystem errors npm reports while rewriting node_modules', () => {
        expect(isRetryableFsError(new Error('npm error code ENOTEMPTY\nnpm error ENOTEMPTY: directory not empty, rmdir \'/x/node_modules/moment/locale\''))).to.equal(true);
        expect(isRetryableFsError(new Error('npm error code E404\nnpm error 404 Not Found'))).to.equal(false);
        expect(isRetryableFsError(null)).to.equal(false);
    });

    it('finds the package root npm could not remove', () => {
        const runtimeDir = path.join(tempDir, 'runtime');
        const message = 'npm error path ' + path.join(runtimeDir, 'node_modules', 'moment', 'locale')
            + '\nnpm error ENOTEMPTY: directory not empty, rmdir \'' + path.join(runtimeDir, 'node_modules', 'moment', 'locale') + '\'';
        expect(findPackageRootInError(message, runtimeDir))
            .to.equal(path.join(runtimeDir, 'node_modules', 'moment'));

        const scoped = path.join(runtimeDir, 'node_modules', '@scope', 'pkg', 'dist');
        expect(findPackageRootInError(`rmdir '${scoped}'`, runtimeDir))
            .to.equal(path.join(runtimeDir, 'node_modules', '@scope', 'pkg'));

        expect(findPackageRootInError("rmdir '/elsewhere/node_modules/moment/locale'", runtimeDir)).to.equal(null);
        expect(findPackageRootInError('npm error code ENOTEMPTY', runtimeDir)).to.equal(null);
        // never node_modules itself or a whole scope
        expect(findPackageRootInError(`rmdir '${path.join(runtimeDir, 'node_modules')}'`, runtimeDir)).to.equal(null);
        expect(findPackageRootInError(`rmdir '${path.join(runtimeDir, 'node_modules', '@scope')}'`, runtimeDir)).to.equal(null);
    });

    it('finds the package root in Windows paths', () => {
        const message = "rmdir 'C:\\data\\_pkg\\runtime\\node_modules\\moment\\locale'";
        if (path.sep === '\\') {
            expect(findPackageRootInError(message, 'C:\\data\\_pkg\\runtime')).to.equal('C:\\data\\_pkg\\runtime\\node_modules\\moment');
        } else {
            // a Windows path is never inside a POSIX runtime folder
            expect(findPackageRootInError(message, '/data/_pkg/runtime')).to.equal(null);
        }
    });

    it('keeps the installed packages when the error names no package of the runtime', async () => {
        const otherDir = path.join(tempDir, 'runtime', 'node_modules', 'other-plugin');
        fs.mkdirSync(otherDir, { recursive: true });
        let calls = 0;
        const service = createRuntimeService({
            packageDir: tempDir,
            runNpmCommand: async () => {
                calls++;
                throw new Error("npm error code EACCES\nnpm error EACCES: permission denied, mkdir '/root/.npm/_cacache'");
            },
        });

        let error = null;
        try {
            await service.installPackage('some-plugin', '1.0.0');
        } catch (err) {
            error = err;
        }
        expect(calls).to.equal(3);
        expect(error && error.message).to.contain('EACCES');
        expect(fs.existsSync(otherDir)).to.equal(true);
    });

    it('removes the incomplete package and retries an install that fails with ENOTEMPTY', async () => {
        const momentDir = path.join(tempDir, 'runtime', 'node_modules', 'moment');
        fs.mkdirSync(path.join(momentDir, 'locale'), { recursive: true });
        fs.writeFileSync(path.join(momentDir, 'locale', 'af.js'), '// leftover');

        const calls = [];
        const service = createRuntimeService({
            packageDir: tempDir,
            runNpmCommand: async (args) => {
                calls.push(args);
                if (calls.length === 1) {
                    throw new Error('npm error code ENOTEMPTY\nnpm error syscall rmdir\nnpm error path '
                        + path.join(momentDir, 'locale')
                        + '\nnpm error ENOTEMPTY: directory not empty, rmdir \'' + path.join(momentDir, 'locale') + '\'');
                }
                return '';
            },
        });

        const current = await service.installPackage('some-plugin', '1.0.0');

        expect(calls).to.have.lengthOf(2);
        expect(calls[1]).to.deep.equal(calls[0]);
        expect(fs.existsSync(momentDir)).to.equal(false);
        expect(current).to.equal('1.0.0');
    });

    it('does not retry an install that fails for a non-filesystem reason', async () => {
        let calls = 0;
        const service = createRuntimeService({
            packageDir: tempDir,
            runNpmCommand: async () => {
                calls++;
                throw new Error('npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/nope');
            },
        });

        let error = null;
        try {
            await service.installPackage('nope', '9.9.9');
        } catch (err) {
            error = err;
        }
        expect(calls).to.equal(1);
        expect(error && error.message).to.contain('E404');
    });

    it('gives up after three attempts on a persistent ENOTEMPTY', async () => {
        let calls = 0;
        const service = createRuntimeService({
            packageDir: tempDir,
            runNpmCommand: async () => {
                calls++;
                throw new Error('npm error code ENOTEMPTY: directory not empty, rmdir \'/x/node_modules/moment/locale\'');
            },
        });

        let error = null;
        try {
            await service.installPackage('some-plugin', '1.0.0');
        } catch (err) {
            error = err;
        }
        expect(calls).to.equal(3);
        expect(error && error.message).to.contain('ENOTEMPTY');
    });

    it('runs installs and uninstalls one at a time', async () => {
        let active = 0;
        let maxActive = 0;
        const order = [];
        const service = createRuntimeService({
            packageDir: tempDir,
            runNpmCommand: async (args) => {
                active++;
                maxActive = Math.max(maxActive, active);
                await new Promise((resolve) => setTimeout(resolve, 20));
                order.push(args[args.length - 1]);
                active--;
                return '';
            },
        });

        await Promise.all([
            service.installPackage('first', '1.0.0'),
            service.installPackage('second', '2.0.0'),
            service.uninstallPackage('third'),
        ]);

        expect(maxActive).to.equal(1);
        expect(order).to.deep.equal(['first@1.0.0', 'second@2.0.0', 'third']);
    });

    // spec 018: time limit of an install, direct packages of the runtime
    it('passes the install time limit to the npm command and does not retry a timeout', async () => {
        const calls = [];
        const service = createRuntimeService({
            packageDir: tempDir,
            runNpmCommand: async (args, options) => {
                calls.push(options);
                const error = new Error('npm install timed out after 1 s');
                error.code = 'npm_runtime_timeout';
                throw error;
            },
        });
        let error;
        await service.installPackage('slow', '1.0.0', { timeoutMs: 1000 }).catch(err => { error = err; });
        expect(error.code).to.equal('npm_runtime_timeout');
        expect(calls).to.deep.equal([{ timeoutMs: 1000 }]);
        await service.installPackage('fast', '1.0.0').catch(() => {});
        expect(calls[1]).to.deep.equal({ timeoutMs: 0 });
    });

    it('kills a command that runs past its time limit', async function () {
        this.timeout(10000);
        const started = Date.now();
        let error;
        await _runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], os.tmpdir(), { timeoutMs: 300 })
            .catch(err => { error = err; });
        expect(error.code).to.equal('npm_runtime_timeout');
        expect(Date.now() - started).to.be.below(5000);
        const ok = await _runCommand(process.execPath, ['-e', 'process.stdout.write("ok")'], os.tmpdir(), { timeoutMs: 5000 });
        expect(ok).to.equal('ok');
    });

    it('lists the direct packages of the runtime, not their dependencies', () => {
        const service = createRuntimeService({ packageDir: tempDir, runNpmCommand: async () => '' });
        const runtimeDir = path.join(tempDir, 'runtime');
        fs.writeFileSync(path.join(runtimeDir, 'package.json'), JSON.stringify({
            name: 'fuxa-plugin-runtime', dependencies: { 'node-opcua': '2.149.0', 'gone': '1.0.0' },
        }));
        for (const [name, version] of [['node-opcua', '2.149.0'], ['transitive-dep', '0.1.0']]) {
            const dir = path.join(runtimeDir, 'node_modules', name);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }));
        }
        expect(service.getDirectPackages()).to.deep.equal({ 'node-opcua': '2.149.0' });
    });
    // spec 029 (ADR-005): npm 12 runs only approved install scripts; an update is read again on the next require
    it('approves the install scripts it is given in the runtime package.json, keeping other entries', () => {
        const runtimeDir = path.join(tempDir, 'runtime');
        fs.mkdirSync(runtimeDir, { recursive: true });
        fs.writeFileSync(path.join(runtimeDir, 'package.json'), JSON.stringify({ name: 'x', private: true, allowScripts: { other: true } }));
        createRuntimeService({ packageDir: tempDir, allowScripts: ['canvas'] });
        const pkg = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'package.json'), 'utf8'));
        expect(pkg.allowScripts).to.deep.equal({ other: true, canvas: true });
        expect(pkg.name).to.equal('x');
        const fresh = createRuntimeService({ packageDir: path.join(tempDir, 'fresh'), allowScripts: ['canvas'] });
        expect(JSON.parse(fs.readFileSync(fresh.getPaths().runtimePackageJson, 'utf8')).allowScripts).to.deep.equal({ canvas: true });
    });

    it('forgets the loaded modules of a package after installing it', async () => {
        const service = createRuntimeService({ packageDir: tempDir, runNpmCommand: async () => '' });
        const moduleDir = path.join(service.getPaths().runtimeDir, 'node_modules', 'demo');
        fs.mkdirSync(moduleDir, { recursive: true });
        fs.writeFileSync(path.join(moduleDir, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', main: 'index.js' }));
        fs.writeFileSync(path.join(moduleDir, 'index.js'), 'module.exports = 1;');
        expect(service.require('demo')).to.equal(1);
        fs.writeFileSync(path.join(moduleDir, 'index.js'), 'module.exports = 2;');
        expect(service.require('demo')).to.equal(1, 'cached before the install');
        await service.installPackage('demo', '2.0.0');
        expect(service.require('demo')).to.equal(2);
    });
});
