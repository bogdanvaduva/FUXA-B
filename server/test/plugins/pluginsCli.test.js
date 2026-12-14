'use strict';

/**
 * Spec 020, TASK-005: the plugins command (npm run plugins). The runtime service is stubbed except for
 * the list test, which uses a real runtime folder and a real bundle.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const tar = require('tar');
const { execFileSync } = require('child_process');

const cli = require('../../runtime/plugins/cli');
const { platformStamp } = require('../../runtime/plugins/npm-runtime-service');

describe('Plugins command (spec 020)', function () {
    let expect, tempDir, out, err;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-plugins-cli-'));
        out = [];
        err = [];
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    function fakeService(overrides) {
        const calls = [];
        const service = Object.assign({
            calls,
            async installPackage(name, version, options) { calls.push(['install', name, version, options]); return version; },
            async installFile(file, options) { calls.push(['installFile', file, options]); return { name: 'drv', version: '1.0.0' }; },
            async uninstallPackage(name) { calls.push(['uninstall', name]); },
            async packBundle(name, outDir) { calls.push(['pack', name, outDir]); return path.join(outDir || tempDir, `${name}-1.0.0.tgz`); },
            isRuntimeManaged: (name) => name === 'drv',
        }, overrides || {});
        return service;
    }

    function runWith(argv, service, settings) {
        return cli.run(argv, {
            settings: Object.assign({ packageDir: tempDir, plugins: { installTimeout: 60 } }, settings || {}),
            service, out: line => out.push(line), err: line => err.push(line),
        });
    }

    it('installs name@version with the time limit and clears an old error (AC-2)', async () => {
        fs.writeFileSync(path.join(tempDir, 'plugin-errors.json'), JSON.stringify({ '@acme/drv': { version: '1.0.0', message: 'x', time: 't' } }));
        const service = fakeService();
        expect(await runWith(['install', '@acme/drv@1.0.0'], service)).to.equal(0);
        expect(service.calls).to.deep.equal([['install', '@acme/drv', '1.0.0', { timeoutMs: 60000 }]]);
        expect(JSON.parse(fs.readFileSync(path.join(tempDir, 'plugin-errors.json'), 'utf8'))).to.deep.equal({});
    });

    it('keeps the error of a failed install and exits 1', async () => {
        const service = fakeService({ installPackage: async () => { throw new Error('ETIMEDOUT'); } });
        expect(await runWith(['install', 'drv@1.0.0'], service)).to.equal(1);
        expect(JSON.parse(fs.readFileSync(path.join(tempDir, 'plugin-errors.json'), 'utf8')).drv).to.include({ version: '1.0.0', message: 'ETIMEDOUT' });
        expect(err.join('\n')).to.match(/ETIMEDOUT/);
    });

    it('refuses an invalid name or a missing exact version without running npm (AC-2)', async () => {
        const service = fakeService();
        for (const spec of ['drv', 'bad name@1.0.0', 'drv@^1.0.0', 'drv@1 && evil', '']) {
            expect(await runWith(['install', spec], service)).to.equal(1);
        }
        expect(await runWith(['remove', 'bad name'], service)).to.equal(1);
        expect(await runWith(['pack', '../x'], service)).to.equal(1);
        expect(service.calls).to.deep.equal([]);
    });

    it('installs a bundle file, removes and packs (AC-2)', async () => {
        const service = fakeService();
        const file = path.join(tempDir, 'drv.tgz');
        fs.writeFileSync(file, 'x');
        expect(await runWith(['install', '--file', file], service)).to.equal(0);
        expect(await runWith(['install', '--file', path.join(tempDir, 'missing.tgz')], service)).to.equal(1);
        expect(await runWith(['remove', 'drv'], service)).to.equal(0);
        expect(await runWith(['remove', 'other'], service)).to.equal(1);
        expect(await runWith(['pack', 'drv', '--out', 'bundles'], service)).to.equal(0);
        expect(service.calls).to.deep.equal([
            ['installFile', path.resolve(file), { timeoutMs: 60000 }],
            ['uninstall', 'drv'],
            ['pack', 'drv', path.resolve('bundles')],
        ]);
        expect(await runWith(['nonsense'], service)).to.equal(1);
    });

    it('lists the plugins, their source, the last errors and the bundles (real runtime folder)', async () => {
        const runtimeDir = path.join(tempDir, 'runtime');
        fs.mkdirSync(path.join(runtimeDir, 'node_modules', 'drv'), { recursive: true });
        fs.writeFileSync(path.join(runtimeDir, 'node_modules', 'drv', 'package.json'), JSON.stringify({ name: 'drv', version: '1.0.0' }));
        fs.mkdirSync(path.join(runtimeDir, 'node_modules', 'node-opcua'), { recursive: true });
        fs.writeFileSync(path.join(runtimeDir, 'node_modules', 'node-opcua', 'package.json'), JSON.stringify({ name: 'node-opcua', version: '2.149.0' }));
        fs.writeFileSync(path.join(runtimeDir, 'package.json'), JSON.stringify({ name: 'fuxa-plugin-runtime', dependencies: { drv: 'file:../offline/drv-1.0.0.tgz', 'node-opcua': '2.149.0' } }));
        fs.writeFileSync(path.join(tempDir, 'plugin-errors.json'), JSON.stringify({ 'modbus-serial': { version: '8.0.19', message: 'registry not reachable', time: '2026-12-14T10:00:00.000Z' } }));
        const work = path.join(tempDir, 'w');
        fs.mkdirSync(path.join(work, 'package'), { recursive: true });
        fs.writeFileSync(path.join(work, 'package', 'package.json'), JSON.stringify({ name: 'drv', version: '1.0.0', fuxaBundle: platformStamp() }));
        fs.mkdirSync(path.join(tempDir, 'offline'));
        tar.c({ gzip: true, file: path.join(tempDir, 'offline', 'drv-1.0.0.tgz'), cwd: work, sync: true }, ['package']);
        expect(await runWith(['list'])).to.equal(0);
        const text = out.join('\n');
        expect(text).to.include('drv@1.0.0  (bundle)');
        expect(text).to.include('node-opcua@2.149.0');
        expect(text).to.include('modbus-serial@8.0.19 2026-12-14T10:00:00.000Z: registry not reachable');
        expect(text).to.match(/drv-1\.0\.0\.tgz: drv@1\.0\.0 \w+-\w+, Node ABI/);
    });

    it('runs as npm run plugins with --userDir (folders as main.js)', () => {
        const userDir = path.join(tempDir, 'user');
        fs.mkdirSync(path.join(userDir, '_appdata'), { recursive: true });
        const output = execFileSync(process.execPath, [path.join(__dirname, '../../scripts/plugins.js'), 'list', '--userDir', userDir], { encoding: 'utf8' });
        expect(output).to.include(`Plugins in ${path.join(userDir, '_pkg', 'runtime')}`);
        expect(output).to.include(`Bundles in ${path.join(userDir, '_pkg', 'offline')}`);
    });
});
