'use strict';

/**
 * Spec 020, TASK-001: plugin installation from a registry mirror or from offline bundles, and the
 * bundle builder. npm is stubbed; the tarballs are real (tar).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const tar = require('tar');

const {
    createRuntimeService,
    bundleFileName,
    readBundleManifest,
    checkBundlePlatform,
    platformStamp,
    isValidPackageSpec,
} = require('../../runtime/plugins/npm-runtime-service');

function writePackage(dir, content) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(content));
}

/** An npm package file holding package/package.json (and package/node_modules when given) */
function makeTarball(file, manifest, nested) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-tgz-'));
    try {
        writePackage(path.join(work, 'package'), manifest);
        (nested || []).forEach(dep => writePackage(path.join(work, 'package', 'node_modules', ...dep.split('/')), { name: dep, version: '1.0.0' }));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        tar.c({ gzip: true, file: file, cwd: work, sync: true, portable: true }, ['package']);
    } finally {
        fs.rmSync(work, { recursive: true, force: true });
    }
}

function tarEntries(file) {
    const entries = [];
    tar.t({ file: file, sync: true, onReadEntry: entry => entries.push(entry.path.replace(/\/$/, '')) });
    return entries;
}

describe('Plugin installation sources (spec 020)', function () {
    let expect, tempDir, calls;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-offline-'));
        calls = [];
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    function service(options) {
        return createRuntimeService(Object.assign({
            packageDir: tempDir,
            runNpmCommand: async (args, commandOptions) => { calls.push([args, commandOptions]); return ''; },
        }, options || {}));
    }

    it('names a bundle as npm pack does and validates package specs', () => {
        expect(bundleFileName('node-opcua', '2.149.0')).to.equal('node-opcua-2.149.0.tgz');
        expect(bundleFileName('@acme/helper', '1.2.3')).to.equal('acme-helper-1.2.3.tgz');
        expect(isValidPackageSpec('@acme/helper', '1.2.3')).to.equal(true);
        expect(isValidPackageSpec('bad name', '1.0.0')).to.equal(false);
        expect(isValidPackageSpec('x', '1 && evil')).to.equal(false);
    });

    it('installs from the registry setting when there is no bundle (AC-3)', async () => {
        await service({ registry: 'http://mirror.local:4873/' }).installPackage('node-opcua', '2.149.0');
        expect(calls[0][0]).to.deep.equal(['install', '--no-audit', '--no-fund', '--save-exact',
            '--registry=http://mirror.local:4873/', 'node-opcua@2.149.0']);
        calls = [];
        await service().installPackage('node-opcua', '2.149.0');
        expect(calls[0][0]).to.deep.equal(['install', '--no-audit', '--no-fund', '--save-exact', 'node-opcua@2.149.0']);
    });

    it('installs a stamped bundle of the offline folder offline, without scripts and without the registry (AC-3)', async () => {
        makeTarball(path.join(tempDir, 'offline', 'acme-helper-1.2.3.tgz'),
            { name: '@acme/helper', version: '1.2.3', fuxaBundle: platformStamp() }, ['dep-a']);
        await service({ registry: 'http://mirror.local:4873/' }).installPackage('@acme/helper', '1.2.3', { timeoutMs: 1000 });
        expect(calls[0][0]).to.deep.equal(['install', '--no-audit', '--no-fund', '--save-exact',
            '--offline', '--ignore-scripts', '../offline/acme-helper-1.2.3.tgz']);
        expect(calls[0][1]).to.deep.equal({ timeoutMs: 1000 });
    });

    it('uses a custom offline folder relative to the package folder', async () => {
        makeTarball(path.join(tempDir, 'bundles', 'x-1.0.0.tgz'), { name: 'x', version: '1.0.0', fuxaBundle: platformStamp() });
        const svc = service({ offlineDir: 'bundles' });
        expect(svc.getPaths().offlineDir).to.equal(path.join(tempDir, 'bundles'));
        await svc.installPackage('x', '1.0.0');
        expect(calls[0][0].slice(-1)).to.deep.equal(['../bundles/x-1.0.0.tgz']);
    });

    it('installs an unstamped package file like a registry package', async () => {
        makeTarball(path.join(tempDir, 'offline', 'x-1.0.0.tgz'), { name: 'x', version: '1.0.0' });
        await service({ registry: 'http://mirror.local/' }).installPackage('x', '1.0.0');
        expect(calls[0][0]).to.deep.equal(['install', '--no-audit', '--no-fund', '--save-exact',
            '--registry=http://mirror.local/', '../offline/x-1.0.0.tgz']);
    });

    it('refuses a bundle of another platform or another package before npm runs (AC-3)', async () => {
        const other = Object.assign(platformStamp(), { arch: process.arch === 'arm64' ? 'x64' : 'arm64' });
        expect(checkBundlePlatform({ fuxaBundle: other })).to.match(/built for arch/);
        expect(checkBundlePlatform({})).to.equal(null);
        makeTarball(path.join(tempDir, 'offline', 'x-1.0.0.tgz'), { name: 'x', version: '1.0.0', fuxaBundle: other });
        let error;
        await service().installPackage('x', '1.0.0').catch(err => { error = err; });
        expect(error.message).to.match(/doesn't fit this machine/);
        makeTarball(path.join(tempDir, 'offline', 'y-1.0.0.tgz'), { name: 'z', version: '1.0.0' });
        error = null;
        await service().installPackage('y', '1.0.0').catch(err => { error = err; });
        expect(error.message).to.match(/holds 'z@1.0.0'/);
        expect(calls).to.deep.equal([]);
    });

    it('installs a bundle file: copied into the offline folder, then installed from there', async () => {
        const file = path.join(tempDir, 'download', 'anything.tgz');
        makeTarball(file, { name: '@acme/helper', version: '1.2.3', fuxaBundle: platformStamp() });
        const result = await service().installFile(file);
        expect(result).to.deep.equal({ name: '@acme/helper', version: '1.2.3' });
        expect(fs.existsSync(path.join(tempDir, 'offline', 'acme-helper-1.2.3.tgz'))).to.equal(true);
        expect(calls[0][0].slice(-1)).to.deep.equal(['../offline/acme-helper-1.2.3.tgz']);
        makeTarball(file, { name: 'Bad Name', version: '1.0.0' });
        let error;
        await service().installFile(file).catch(err => { error = err; });
        expect(error.message).to.match(/no valid package name/);
    });

    it('packs an installed package with its dependency tree, bundleDependencies and the stamp', async () => {
        writePackage(path.join(tempDir, 'runtime', 'node_modules', 'drv'), { name: 'drv', version: '2.0.0' });
        const svc = service({
            runNpmCommand: async (args, options) => {
                calls.push([args, options && options.cwd]);
                if (args[0] === 'install') {
                    const modules = path.join(options.cwd, 'node_modules');
                    writePackage(path.join(modules, 'drv'), { name: 'drv', version: '2.0.0', files: ['lib'] });
                    fs.writeFileSync(path.join(modules, 'drv', '.npmignore'), 'build\n');
                    writePackage(path.join(modules, 'dep-a'), { name: 'dep-a', version: '1.0.0' });
                    writePackage(path.join(modules, '@s', 'dep-b'), { name: '@s/dep-b', version: '1.0.0' });
                    fs.mkdirSync(path.join(modules, '.bin'), { recursive: true });
                    fs.writeFileSync(path.join(modules, '.package-lock.json'), '{}');
                } else if (args[0] === 'pack') {
                    const out = path.join(os.tmpdir(), `fuxa-pack-${process.pid}.tgz`);
                    tar.c({ gzip: true, file: out, cwd: path.dirname(options.cwd), sync: true }, ['package']);
                    fs.renameSync(out, path.join(options.cwd, 'drv-2.0.0.tgz'));
                }
                return '';
            },
        });
        const out = path.join(tempDir, 'out');
        const file = await svc.packBundle('drv', out);
        expect(file).to.equal(path.join(out, 'drv-2.0.0.tgz'));
        expect(calls.map(call => call[0][0])).to.deep.equal(['install', 'pack']);
        expect(calls[0][0].slice(-1)).to.deep.equal(['drv@2.0.0']);
        expect(calls[1][0]).to.deep.equal(['pack', '--ignore-scripts', '--pack-destination', '.']);
        const manifest = readBundleManifest(file);
        expect(manifest.bundleDependencies).to.deep.equal(['@s/dep-b', 'dep-a']);
        expect(manifest.fuxaBundle).to.deep.equal(platformStamp());
        expect(manifest.files).to.equal(undefined);
        const entries = tarEntries(file);
        expect(entries).to.include('package/node_modules/dep-a/package.json');
        expect(entries).to.include('package/node_modules/@s/dep-b/package.json');
        expect(entries.some(entry => entry.includes('.bin') || entry.endsWith('.npmignore'))).to.equal(false);
    });

    it('refuses to pack a package not installed in the runtime', async () => {
        let error;
        await service().packBundle('nothing').catch(err => { error = err; });
        expect(error.message).to.match(/not installed/);
        expect(calls).to.deep.equal([]);
    });

    it('lists the bundles of the offline folder with their platform', () => {
        makeTarball(path.join(tempDir, 'offline', 'x-1.0.0.tgz'), { name: 'x', version: '1.0.0', fuxaBundle: platformStamp() });
        fs.writeFileSync(path.join(tempDir, 'offline', 'broken.tgz'), 'not a tarball');
        const list = service().listBundles();
        expect(list['x-1.0.0.tgz']).to.include({ name: 'x', version: '1.0.0', fits: true });
        expect(list['broken.tgz'].error).to.be.a('string');
    });
});
