// The product is called bSCADA (docs/specs/025-rebrand-bscada, design §8): no "FUXA-B" left where people
// read the product's name, the language files name bSCADA, the technical names that must stay "fuxa"
// are still there (guard against a blind search-and-replace), device type labels.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const root = path.join(__dirname, '../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const BINARY = /\.(png|jpe?g|gif|ico|icns|svg|woff2?|ttf|eot|otf|pdf|zip|tgz|gz|tar|db|mp4|webm|wav|mp3|exe|dll|node|wasm|map)$/i;

function trackedTextFiles() {
    return execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
        .toString('utf8').split('\0').filter(Boolean)
        .filter(f => !BINARY.test(f))
        .filter(f => !/(^|\/)(node_modules|dist)\//.test(f));
}

// where "FUXA-B" may stay (design §8.1)
const ALLOWED_FILES = [
    /^CHANGELOG\.md$/,                              // history
    /^docs\/specs\/(?!025-)/,                       // specs of earlier work: history
    /^docs\/specs\/025-rebrand-bscada\//,           // this spec talks about the old name
    /^client\/test\/brand\.test\.cjs$/,
    /^tools\/docs-redirects\//,                      // redirects from the old docs address (spec 026 ADR-001)
    /^client\/test\/docs-redirects\.test\.cjs$/,
];
const ALLOWED_MATCHES = [
    /`FUXA-B`|"FUXA-B"/g,                          // the old name quoted, where the docs explain the rename
    /^\s+Using-FUXA-B\.md: Using-bSCADA\.md$/gm,    // mkdocs redirect key (ADR-002)
];

// spec 026: the repository and the site moved, so no address with the old name either
test('no "FUXA-B" left outside the history', () => {
    const found = [];
    for (const file of trackedTextFiles()) {
        if (ALLOWED_FILES.some(re => re.test(file))) continue;
        let text;
        try { text = read(file); } catch { continue; }
        if (!text.includes('FUXA-B')) continue;
        for (const re of ALLOWED_MATCHES) text = text.replace(re, '');
        text.split(/\r?\n/).forEach((line, i) => {
            if (line.includes('FUXA-B')) found.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
        });
    }
    assert.deepEqual(found, []);
});

test('every language file names bSCADA in the product titles', () => {
    const dir = path.join(root, 'client/src/assets/i18n');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
    assert.ok(files.length >= 13);
    for (const file of files) {
        const texts = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        for (const key of ['sidenav.title', 'dlg.info-title']) {
            if (key in texts) assert.equal(texts[key], 'bSCADA', `${file} ${key}`);
        }
        // some translations leave the product name out (ja "ヘルプ"); none may still say FUXA
        for (const key of ['header.help', 'tutorial.title', 'device.property-server']) {
            if (key in texts) assert.doesNotMatch(texts[key], /fuxa/i, `${file} ${key}`);
        }
    }
    const en = JSON.parse(read('client/src/assets/i18n/en.json'));
    for (const key of ['header.help', 'tutorial.title', 'device.property-server']) assert.match(en[key], /bSCADA/, key);
    assert.match(en['dlg.info-based-on'], /FUXA/);
    assert.ok(read('client/src/app/header/info.dialog.html').includes("'dlg.info-based-on' | translate"));
    assert.match(read('client/src/index.html'), /<title>bSCADA<\/title>/);
});

// names that data, deployments and integrations depend on (data-model.md): never renamed
const PROTECTED = [
    ['server/api/auth/index.js', 'fuxa_refresh'],
    ['server/api/auth/oidc/index.js', 'fuxa_oidc_state'],
    ['server/runtime/devices/tag-permission.js', 'x-fuxa-unauthorized'],
    ['client/src/app/_helpers/tag-unauthorized-interceptor.ts', 'x-fuxa-unauthorized'],
    ['server/gateway/settings.js', 'FUXA_ROLE'],
    ['server/runtime/ha/pg-lease.js', 'fuxa_ha_lease'],
    ['server/runtime/project/storage/postgres/index.js', 'fuxa_presence'],
    ['server/runtime/project/prjstorage.js', 'project.fuxap.db'],
    ['server/runtime/project/visibility-rules.js', 'fuxa_element_visibility'],
    ['client/src/app/_services/script.service.ts', 'fuxaScriptAPI'],
    ['client/src/app/_models/device.ts', "FuxaServer = 'FuxaServer'"],
    ['client/src/app/_models/device.ts', "FuxaRemote = 'FuxaRemote'"],
    ['client/src/app/_models/device.ts', "name: 'FUXA'"],
];

test('the technical names that stay "fuxa" are still there', () => {
    const missing = PROTECTED.filter(([file, token]) => !read(file).includes(token)).map(p => p.join(': '));
    assert.deepEqual(missing, []);
});

test('the client and server npm packages are named bscada (ADR-001 amendment)', () => {
    assert.equal(JSON.parse(read('client/package.json')).name, 'bscada');
    assert.equal(JSON.parse(read('server/package.json')).name, 'bscada-server');
});

function load(relative) {
    const filename = path.join(root, 'client/src/app', relative);
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    });
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: () => ({}) }, { filename });
    return exports;
}

test('device types that name the product are shown with bSCADA labels', () => {
    const device = load('_models/device.ts');
    assert.equal(device.deviceTypeLabel('FuxaServer'), 'bSCADA server');
    assert.equal(device.deviceTypeLabel('FuxaRemote'), 'Remote bSCADA server');
    assert.equal(device.deviceTypeLabel('ModbusTCP'), 'ModbusTCP');
    assert.equal(device.DeviceType.FuxaServer, 'FuxaServer');
    assert.equal(device.DeviceType.FuxaRemote, 'FuxaRemote');
    for (const [component, call] of [
        ['device/device-property/device-property.component', 'deviceTypeLabel(type.value)'],
        ['device/device-map/device-map.component', 'deviceTypeLabel(element.type)'],
    ]) {
        assert.ok(read(`client/src/app/${component}.html`).includes(call), component);
        assert.match(read(`client/src/app/${component}.ts`), /deviceTypeLabel = deviceTypeLabel;/, component);
    }
});

// the desktop app's identity moved to bSCADA in spec 026 (ADR-003): checked in desktop-migrate.test.cjs

test('the project links to the renamed repository and docs site (spec 026)', () => {
    const repo = 'https://github.com/bogdanvaduva/bSCADA';
    for (const file of ['client/package.json', 'server/package.json']) {
        assert.equal(JSON.parse(read(file)).repository.url, repo + '.git', file);
    }
    const mkdocs = read('mkdocs.yml');
    assert.match(mkdocs, /^site_url: https:\/\/bogdanvaduva\.github\.io\/bSCADA\/$/m);
    assert.ok(mkdocs.includes('link: ' + repo + '\n') || mkdocs.includes('link: ' + repo + '\r\n'));
    assert.ok(read('README.md').includes('git clone ' + repo + '.git'));
    assert.ok(read('SECURITY.md').includes(repo + '/security/advisories/new'));
    assert.ok(read('app/electron/main.js').includes("shell.openExternal('https://bogdanvaduva.github.io/bSCADA/')"));
    assert.ok(read('client/src/app/editor/setup/setup.component.ts').includes("window.open('https://bogdanvaduva.github.io/bSCADA/'"));
});

test('the compose file runs the bSCADA image, the install docs do not use upstream example names', () => {
    const compose = read('compose.yml');
    assert.match(compose, /^\s+image: ghcr\.io\/bogdanvaduva\/bscada:latest\s*$/m);
    assert.ok(!/frangoteam\/fuxa/.test(compose), 'compose.yml pulls the upstream image');
    // example names people choose (service, image tag, unit, folder, base path) say bscada; stored names stay fuxa
    for (const file of ['docs/HowTo-Scaling.md', 'docs/Installing-and-Running.md', 'docs/HowTo-High-Availability.md']) {
        const text = read(file);
        for (const name of [/fuxa-b\b/, /x-fuxa\b/, /fuxa\.service/, /systemctl stop fuxa/, /backend fuxa/, /\/fuxa\//, /\bFuxa\b/]) {
            assert.ok(!name.test(text), `${file}: ${name}`);
        }
    }
});
