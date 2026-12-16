// Redirect pages for the old docs address (docs/specs/026-rebrand-repository, ADR-001).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.join(__dirname, '../..');
const { build, redirectPage, targetFor } = require(path.join(root, 'tools/docs-redirects/build.js'));

function fakeSite() {
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'bscada-site-'));
    for (const page of ['', 'Using-bSCADA/', 'Using-FUXA-B/', 'specs/024-draggable-dialogs/prd/']) {
        fs.mkdirSync(path.join(site, page), { recursive: true });
        fs.writeFileSync(path.join(site, page, 'index.html'), '<html></html>');
    }
    fs.mkdirSync(path.join(site, 'assets'));
    fs.writeFileSync(path.join(site, 'assets', 'app.js'), '');
    fs.writeFileSync(path.join(site, '404.html'), '');
    return site;
}

// runs the page's script with a fake location and returns where it sends the reader
function follow(html, href) {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const url = new URL(href);
    let replaced = null;
    const location = { pathname: url.pathname, search: url.search, hash: url.hash, replace: u => { replaced = u; } };
    vm.runInNewContext(script, { location });
    return replaced;
}

test('every page of the site gets a redirect to the same page under /bSCADA/', () => {
    const site = fakeSite();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bscada-redirects-'));
    const written = build({ siteDir: site, outDir: out });
    assert.deepEqual(written.map(w => w.from), ['/FUXA-B/', '/FUXA-B/Using-FUXA-B/', '/FUXA-B/Using-bSCADA/', '/FUXA-B/specs/024-draggable-dialogs/prd/']);
    const deep = fs.readFileSync(path.join(out, 'FUXA-B/specs/024-draggable-dialogs/prd/index.html'), 'utf8');
    assert.match(deep, /content="0; url=https:\/\/bogdanvaduva\.github\.io\/bSCADA\/specs\/024-draggable-dialogs\/prd\/"/);
    assert.match(deep, /rel="canonical" href="https:\/\/bogdanvaduva\.github\.io\/bSCADA\/specs\/024-draggable-dialogs\/prd\/"/);
    assert.equal(follow(deep, 'https://bogdanvaduva.github.io/FUXA-B/specs/024-draggable-dialogs/prd/?q=1#ac-3'),
        'https://bogdanvaduva.github.io/bSCADA/specs/024-draggable-dialogs/prd/?q=1#ac-3');
    // the old in-site redirect goes straight to its target
    const using = fs.readFileSync(path.join(out, 'FUXA-B/Using-FUXA-B/index.html'), 'utf8');
    assert.equal(follow(using, 'https://bogdanvaduva.github.io/FUXA-B/Using-FUXA-B/#moving-dialogs'),
        'https://bogdanvaduva.github.io/bSCADA/Using-bSCADA/#moving-dialogs');
    // home page, root of the user site, extras
    assert.equal(follow(fs.readFileSync(path.join(out, 'FUXA-B/index.html'), 'utf8'), 'https://bogdanvaduva.github.io/FUXA-B/'),
        'https://bogdanvaduva.github.io/bSCADA/');
    assert.equal(follow(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), 'https://bogdanvaduva.github.io/'),
        'https://bogdanvaduva.github.io/bSCADA/');
    assert.ok(fs.existsSync(path.join(out, '.nojekyll')));
    assert.match(fs.readFileSync(path.join(out, 'README.md'), 'utf8'), /Never create a repository named `FUXA-B`/);
    assert.ok(!fs.existsSync(path.join(out, 'FUXA-B/assets')));
    fs.rmSync(site, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
});

test('404.html sends any other old address to the same path on the new site', () => {
    const site = fakeSite();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bscada-redirects-'));
    build({ siteDir: site, outDir: out });
    const notFound = fs.readFileSync(path.join(out, '404.html'), 'utf8');
    assert.equal(follow(notFound, 'https://bogdanvaduva.github.io/FUXA-B/HowTo-New/#x'), 'https://bogdanvaduva.github.io/bSCADA/HowTo-New/#x');
    assert.equal(follow(notFound, 'https://bogdanvaduva.github.io/FUXA-B'), 'https://bogdanvaduva.github.io/bSCADA/');
    assert.equal(follow(notFound, 'https://bogdanvaduva.github.io/other/page/'), 'https://bogdanvaduva.github.io/bSCADA/');
    fs.rmSync(site, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
});

test('targets and escaping', () => {
    assert.equal(targetFor('Using-FUXA-B/'), 'Using-bSCADA/');
    assert.equal(targetFor('HowTo-Gateway/'), 'HowTo-Gateway/');
    assert.match(redirectPage('https://x/a"b<c'), /url=https:\/\/x\/a&quot;b&lt;c/);
    assert.throws(() => build({ siteDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bscada-empty-')), outDir: os.tmpdir() }), /mkdocs build/);
});
