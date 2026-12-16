// The desktop app copies the folders of the FUXA-named app once (docs/specs/026-rebrand-repository, ADR-003).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '../..');
const { migrateFolder } = require(path.join(root, 'app/electron/migrate-profile.js'));
const quiet = { log() {}, warn() {} };

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'bscada-migrate-'));
}

function oldProfile(base) {
    const old = path.join(base, 'FUXA');
    fs.mkdirSync(path.join(old, 'Local Storage', 'leveldb'), { recursive: true });
    fs.writeFileSync(path.join(old, 'Local Storage', 'leveldb', '000003.log'), 'token');
    fs.writeFileSync(path.join(old, 'Preferences'), '{}');
    fs.mkdirSync(path.join(old, 'Cache', 'Cache_Data'), { recursive: true });
    fs.writeFileSync(path.join(old, 'Cache', 'Cache_Data', 'data_0'), 'x');
    fs.mkdirSync(path.join(old, 'Code Cache'));
    fs.writeFileSync(path.join(old, 'SingletonLock'), '');
    fs.writeFileSync(path.join(old, 'lockfile'), '');
    return old;
}

test('the first start copies the old folder without caches and lock files', () => {
    const base = tempDir();
    const old = oldProfile(base);
    const neu = path.join(base, 'bSCADA');
    assert.equal(migrateFolder(old, neu, { log: quiet }), 'copied');
    assert.equal(fs.readFileSync(path.join(neu, 'Local Storage', 'leveldb', '000003.log'), 'utf8'), 'token');
    assert.ok(fs.existsSync(path.join(neu, 'Preferences')));
    for (const gone of ['Cache', 'Code Cache', 'SingletonLock', 'lockfile']) {
        assert.ok(!fs.existsSync(path.join(neu, gone)), gone);
    }
    assert.ok(!fs.existsSync(neu + '.migrating'));
    // the old folder is untouched
    assert.ok(fs.existsSync(path.join(old, 'Cache', 'Cache_Data', 'data_0')));
    assert.ok(fs.existsSync(path.join(old, 'SingletonLock')));
    fs.rmSync(base, { recursive: true, force: true });
});

test('a later start copies nothing over newer data', () => {
    const base = tempDir();
    const old = oldProfile(base);
    const neu = path.join(base, 'bSCADA');
    migrateFolder(old, neu, { log: quiet });
    fs.writeFileSync(path.join(neu, 'Preferences'), '{"newer":true}');
    fs.writeFileSync(path.join(old, 'Preferences'), '{"older":true}');
    assert.equal(migrateFolder(old, neu, { log: quiet }), 'exists');
    assert.equal(fs.readFileSync(path.join(neu, 'Preferences'), 'utf8'), '{"newer":true}');
    fs.rmSync(base, { recursive: true, force: true });
});

test('no old folder: nothing to do', () => {
    const base = tempDir();
    assert.equal(migrateFolder(path.join(base, 'FUXA'), path.join(base, 'bSCADA'), { log: quiet }), 'no-old');
    assert.ok(!fs.existsSync(path.join(base, 'bSCADA')));
    fs.rmSync(base, { recursive: true, force: true });
});

test('a failed copy leaves no half-copied folder and the old one unchanged', () => {
    const base = tempDir();
    const old = oldProfile(base);
    const neu = path.join(base, 'bSCADA');
    const warnings = [];
    const failing = { skip: [], log: { log() {}, warn: m => warnings.push(m) } };
    const cpSync = fs.cpSync;
    fs.cpSync = (src, dest, opts) => {
        cpSync(src, dest, opts);
        throw new Error('EBUSY: locked');
    };
    try {
        assert.equal(migrateFolder(old, neu, failing), 'failed');
    } finally {
        fs.cpSync = cpSync;
    }
    assert.ok(!fs.existsSync(neu));
    assert.ok(!fs.existsSync(neu + '.migrating'));
    assert.match(warnings[0], /EBUSY/);
    assert.ok(fs.existsSync(path.join(old, 'Preferences')));
    fs.rmSync(base, { recursive: true, force: true });
});

test('main.js copies both folders before it uses them, and the module is packaged', () => {
    const main = fs.readFileSync(path.join(root, 'app/electron/main.js'), 'utf8');
    const profile = main.indexOf("migrateFolder(path.join(profileRoot, app.isPackaged ? 'FUXA' : 'fuxa'), profileDir);");
    const setPath = main.indexOf("app.setPath('userData', profileDir);");
    const config = main.indexOf("migrateFolder(path.join(appData, 'fuxa-app'), configDir);");
    const ready = main.indexOf('app.whenReady()');
    assert.ok(profile > 0 && setPath > profile, 'profile copied before setPath');
    assert.ok(config > 0 && config < ready, 'config copied before the app is ready');
    assert.match(main, /const profileDir = path\.join\(profileRoot, app\.isPackaged \? 'bSCADA' : 'bscada'\);/);
    assert.match(main, /const configDir = path\.join\(appData, 'bscada-app'\);/);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'app/electron/package.json'), 'utf8'));
    assert.ok(pkg.build.files.includes('migrate-profile.js'));
    assert.equal(pkg.name, 'bscada');
    assert.equal(pkg.build.appId, 'com.bogdanvaduva.bscada');
    assert.equal(pkg.build.productName, 'bSCADA');
});
