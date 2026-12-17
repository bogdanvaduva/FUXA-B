// Runtime layout of the controls sized in percent (docs/specs/027-percentage-sizing TASK-002):
// _helpers/view-sizing-layout.ts in Chromium, on a page shaped like the home page (header, side menu,
// scrolling view container) with a 1024 x 768 view holding two repeater-like controls.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require('playwright');
const ts = require('typescript');

const app = path.join(__dirname, '../src/app');
const transpile = file => ts.transpileModule(fs.readFileSync(path.join(app, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const sources = { sizing: transpile('_helpers/control-sizing.ts'), layout: transpile('_helpers/view-sizing-layout.ts') };
let browser;

before(async () => {
    browser = await chromium.launch({ channel: process.env.FUXA_TEST_BROWSER || 'chromium', headless: true });
});

after(async () => {
    await browser?.close();
});

const items = count => Array.from({ length: count }, (_, i) =>
    `<div class="item" style="width:150px;height:60px;flex:none">item ${i}</div>`).join('');

const control = (id, x, y, width, height, extra = '', count = 30) => `
    <g id="${id}" type="svg-ext-own_ctrl-repeat" ${extra}>
        <rect id="${id}-r" x="${x}" y="${y}" width="${width}" height="${height}" stroke-width="0"></rect>
        <foreignObject id="H-${id}" x="${x}" y="${y}" width="${width}" height="${height}">
            <div xmlns="http://www.w3.org/1999/xhtml" id="D-${id}" style="width:100%;height:100%;overflow:auto">
                <input class="search" type="search">
                <div class="items" style="display:flex;flex-wrap:wrap;width:100%">${items(count)}</div>
            </div>
        </foreignObject>
    </g>`;

const page = (body) => `<!doctype html><html><body style="margin:0">
    <div id="header" style="height:48px"></div>
    <div id="container" style="position:absolute;left:0;top:48px;right:0;bottom:0;overflow:auto">
        <div id="host" style="display:table;margin:0 auto">
            <div class="view-container" style="display:table;width:100%">${body}</div>
        </div>
    </div></body></html>`;

const view = (controls) => `<svg id="view" width="1024" height="768" xmlns="http://www.w3.org/2000/svg">
    <g><title>Layer 1</title>
        <rect id="fixed" x="0" y="0" width="200" height="40" fill="#ccc"></rect>
        ${controls}
    </g></svg>`;

async function open(t, viewport, body) {
    const p = await browser.newPage({ viewport });
    const errors = [];
    p.on('pageerror', err => errors.push(err.message));
    t.after(() => p.close());
    await p.setContent(page(body));
    await p.evaluate(({ sources }) => {
        const modules = {};
        const load = (name, source) => {
            const exports = {};
            new Function('require', 'exports', source)(id => id.endsWith('control-sizing') ? modules.sizing : {}, exports);
            modules[name] = exports;
        };
        load('sizing', sources.sizing);
        load('layout', sources.layout);
        window.__sizing = modules;
        window.__resized = [];
        window.__warnings = [];
        const warn = console.warn;
        console.warn = (...args) => { window.__warnings.push(args.join(' ')); warn(...args); };
        window.createLayout = (items, options = {}) => {
            const { ViewSizingLayout } = modules.layout;
            const svg = document.querySelector(options.svg || '#view');
            const area = document.querySelector(options.area || '#container');
            const layout = new ViewSizingLayout(svg, area, ViewSizingLayout.controlsOf(items), {
                designed: { width: 1024, height: 768 }, scaled: !!options.scaled,
                onResized: (id, width, height) => window.__resized.push({ id, width, height })
            });
            layout.start();
            window.__layout = layout;
            return true;
        };
    }, { sources });
    t.after(() => assert.deepEqual(errors, []));
    return p;
}

const frames = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const box = (p, selector) => p.evaluate(s => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}, selector);
const sizes = p => p.evaluate(() => {
    const c = document.querySelector('#container');
    return { clientWidth: c.clientWidth, clientHeight: c.clientHeight, scrollWidth: c.scrollWidth, scrollHeight: c.scrollHeight };
});
const rows = (p, id) => p.evaluate(id => new Set(Array.from(document.querySelectorAll(`#D-${id} .item`)).map(e => e.offsetTop)).size, id);

const twoRepeaters = {
    OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat', sizing: { width: { unit: '%', value: 100 }, left: { unit: '%', value: 0 } } },
    OXC_2: { id: 'OXC_2', type: 'svg-ext-own_ctrl-repeat', sizing: { width: { unit: '%', value: 100 }, left: { unit: '%', value: 0 } } },
};
const twoControls = control('OXC_1', 20, 60, 900, 300) + control('OXC_2', 20, 340, 900, 300, 'transform="translate(0,40)"');

for (const width of [1280, 768, 390]) {
    test(`AC-2: two repeaters 100 % wide fill a ${width} px window, no sideways scroll, items wrap`, async t => {
        const p = await open(t, { width, height: 800 }, view(twoControls));
        await p.evaluate(items => window.createLayout(items), twoRepeaters);
        await frames(p);
        const s = await sizes(p);
        assert.ok(s.scrollWidth <= s.clientWidth, `no horizontal scroll (${s.scrollWidth} > ${s.clientWidth})`);
        for (const id of ['OXC_1', 'OXC_2']) {
            const b = await box(p, `#H-${id}`);
            assert.ok(Math.abs(b.width - s.clientWidth) <= 1, `${id} width ${b.width} = ${s.clientWidth}`);
            assert.ok(Math.abs(b.x) <= 1, `${id} at the left edge (${b.x})`);
            const perRow = Math.floor(s.clientWidth / 150);
            assert.equal(await rows(p, id), Math.ceil(30 / perRow), `${id} items wrap into the width`);
        }
        // the second control keeps its designed top (340 + translate 40), the height stays as designed
        const second = await box(p, '#H-OXC_2');
        assert.equal(Math.round(second.y), 48 + 380);
        assert.equal(Math.round(second.height), 300);
        // the SVG is as large as its content: designed height 768 > 380 + 300, width = the window
        const svg = await p.evaluate(() => ({ w: document.querySelector('#view').getAttribute('width'), h: document.querySelector('#view').getAttribute('height') }));
        assert.equal(Number(svg.w), s.clientWidth);
        assert.ok(Number(svg.h) >= 680);
    });
}

test('AC-3: 50 % wide at left 50 % sits in the right half', async t => {
    for (const width of [1280, 390]) {
        const p = await open(t, { width, height: 700 }, view(control('OXC_1', 20, 60, 900, 300)));
        await p.evaluate(() => window.createLayout({ OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat',
            sizing: { width: { unit: '%', value: 50 }, left: { unit: '%', value: 50 }, top: { unit: '%', value: 10 }, height: { unit: '%', value: 50 } } } }));
        const s = await sizes(p);
        const b = await box(p, '#H-OXC_1');
        assert.ok(Math.abs(b.x - s.clientWidth / 2) <= 1, `left at half (${b.x})`);
        assert.ok(Math.abs(b.width - s.clientWidth / 2) <= 1, `half wide (${b.width})`);
        assert.ok(Math.abs(b.y - 48 - s.clientHeight * 0.1) <= 1, `top at 10 % (${b.y})`);
        assert.ok(Math.abs(b.height - s.clientHeight * 0.5) <= 1, `half high (${b.height})`);
    }
});

test('AC-4: min and max bound the width; below the minimum the area scrolls', async t => {
    const items = { OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat', sizing: { width: { unit: '%', value: 100, min: 320, max: 800 }, left: { unit: '%', value: 0 } } } };
    let p = await open(t, { width: 300, height: 700 }, view(control('OXC_1', 0, 60, 900, 300)));
    await p.evaluate(items => window.createLayout(items), items);
    assert.equal(Math.round((await box(p, '#H-OXC_1')).width), 320);
    const s = await sizes(p);
    assert.ok(s.scrollWidth >= 320 && s.scrollWidth > s.clientWidth, 'the area scrolls to reach the control');
    p = await open(t, { width: 1280, height: 700 }, view(control('OXC_1', 0, 60, 900, 300)));
    await p.evaluate(items => window.createLayout(items), items);
    assert.equal(Math.round((await box(p, '#H-OXC_1')).width), 800);
});

test('AC-5: window, rotation, header and side menu changes resize at once; scroll and input are kept', async t => {
    const p = await open(t, { width: 1280, height: 800 }, view(control('OXC_1', 20, 60, 900, 300, '', 120) +
        control('OXC_2', 20, 340, 900, 300, 'transform="translate(0,40)"')));
    const items = JSON.parse(JSON.stringify(twoRepeaters));
    items.OXC_1.sizing.height = { unit: '%', value: 40 };
    await p.evaluate(items => window.createLayout(items), items);
    await p.fill('#D-OXC_1 input', 'pump');
    await p.evaluate(() => { document.querySelector('#D-OXC_1').scrollTop = 50; });
    assert.equal(await p.evaluate(() => document.querySelector('#D-OXC_1').scrollTop), 50, 'scrolled before the changes');
    // window narrower, then rotated (portrait to landscape)
    for (const viewport of [{ width: 768, height: 800 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
        await p.setViewportSize(viewport);
        await frames(p);
        const s = await sizes(p);
        const b = await box(p, '#H-OXC_1');
        assert.ok(Math.abs(b.width - s.clientWidth) <= 1, `width follows ${viewport.width}: ${b.width} / ${s.clientWidth}`);
        assert.ok(Math.abs(b.height - s.clientHeight * 0.4) <= 1, `height follows ${viewport.height}`);
    }
    // header hidden (the area grows), side menu opened beside the view (the area shrinks)
    await p.evaluate(() => { document.querySelector('#container').style.top = '0px'; });
    await frames(p);
    assert.ok(Math.abs((await box(p, '#H-OXC_1')).height - (await sizes(p)).clientHeight * 0.4) <= 1, 'height after the header is hidden');
    await p.evaluate(() => { document.querySelector('#container').style.left = '200px'; });
    await frames(p);
    assert.ok(Math.abs((await box(p, '#H-OXC_1')).width - (await sizes(p)).clientWidth) <= 1, 'width after the side menu opens');
    assert.equal(await p.inputValue('#D-OXC_1 input'), 'pump');
    assert.ok(await p.evaluate(() => document.querySelector('#D-OXC_1').scrollTop) > 0, 'scroll position kept');
    const resized = await p.evaluate(() => window.__resized);
    assert.ok(resized.filter(r => r.id === 'OXC_1').length >= 4, 'onResized for every change');
    // stopped: no more changes
    await p.evaluate(() => window.__layout.stop());
    const before = (await box(p, '#H-OXC_1')).width;
    await p.setViewportSize({ width: 600, height: 600 });
    await frames(p);
    assert.equal((await box(p, '#H-OXC_1')).width, before);
});

test('AC-6: a scaled view keeps the designed size', async t => {
    const p = await open(t, { width: 390, height: 700 }, view(twoControls));
    await p.evaluate(items => window.createLayout(items, { scaled: true }), twoRepeaters);
    const attrs = await p.evaluate(() => ['H-OXC_1', 'H-OXC_2'].map(id => {
        const fo = document.getElementById(id);
        return [fo.getAttribute('x'), fo.getAttribute('width')];
    }).concat([[document.querySelector('#view').getAttribute('width'), document.querySelector('#view').getAttribute('height')]]));
    // 100 % of the designed 1024 px, left 0 % (the translated group has no x offset)
    assert.deepEqual(attrs, [['0', '1024'], ['0', '1024'], ['1024', '768']]);
});

test('AC-7: a view inside a 600 px panel takes the panel width', async t => {
    const inner = view(control('OXC_1', 20, 60, 900, 300)).replace('id="view"', 'id="inner"');
    const panel = `<svg id="view" width="1024" height="768" xmlns="http://www.w3.org/2000/svg"><g>
        <foreignObject x="10" y="10" width="600" height="400"><div xmlns="http://www.w3.org/1999/xhtml" id="panel" style="width:100%;height:100%;overflow:auto">
        <div style="display:table"><div style="display:table;width:100%">${inner}</div></div></div></foreignObject></g></svg>`;
    const p = await open(t, { width: 1280, height: 800 }, panel);
    await p.evaluate(() => window.createLayout({ OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat',
        sizing: { width: { unit: '%', value: 100 }, left: { unit: '%', value: 0 } } } }, { svg: '#inner', area: '#panel' }));
    const panelWidth = await p.evaluate(() => document.querySelector('#panel').clientWidth);
    assert.equal(Math.round((await box(p, '#H-OXC_1')).width), panelWidth);
    assert.ok(panelWidth <= 600);
});

test('AC-9: a view without sizing has no sized controls and is not touched', async t => {
    const p = await open(t, { width: 390, height: 700 }, view(twoControls));
    const before = await p.evaluate(() => document.querySelector('#view').outerHTML);
    const result = await p.evaluate(() => window.__sizing.layout.ViewSizingLayout.controlsOf({
        OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat' },
        OXC_2: { id: 'OXC_2', type: 'svg-ext-own_ctrl-repeat', sizing: { width: { unit: 'px', value: 10 } } },
        svg_3: { id: 'svg_3', type: 'svg-ext-html_button', sizing: { width: { unit: '%', value: 100 } } },
    }));
    assert.deepEqual(result, []);
    assert.equal(await p.evaluate(() => document.querySelector('#view').outerHTML), before);
});

test('a rotated control is skipped with a warning; a missing one is ignored', async t => {
    const p = await open(t, { width: 390, height: 700 }, view(control('OXC_1', 20, 60, 900, 300, 'transform="rotate(30 400 200)"')));
    await p.evaluate(() => window.createLayout({
        OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat', sizing: { width: { unit: '%', value: 100 } } },
        OXC_9: { id: 'OXC_9', type: 'svg-ext-own_ctrl-repeat', sizing: { width: { unit: '%', value: 100 } } },
    }));
    assert.equal(await p.evaluate(() => document.getElementById('H-OXC_1').getAttribute('width')), '900');
    assert.equal(await p.evaluate(() => document.getElementById('OXC_1').getAttribute('transform')), 'rotate(30 400 200)', 'transform not rewritten');
    assert.equal((await p.evaluate(() => window.__warnings)).length, 1);
});

// A view that overflows its area by a few px (a control at x = 3 that is 100 % wide, the gap under an inline
// SVG) made the area's scrollbars come and go every frame: the page flickered. Needs real scrollbars, which
// headless Chromium hides by default.
test('a view a few px larger than its area does not loop with the scrollbars', async t => {
    const scrolling = await chromium.launch({ channel: process.env.FUXA_TEST_BROWSER || 'chromium', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
    t.after(() => scrolling.close());
    const p = await scrolling.newPage({ viewport: { width: 1280, height: 800 } });
    await p.setContent(page(view(control('OXC_1', 3, 0, 900, 300))));
    const loaded = await p.evaluate(async ({ sources }) => {
        const modules = {};
        const load = (name, source) => {
            const exports = {};
            new Function('require', 'exports', source)(() => modules.sizing, exports);
            modules[name] = exports;
        };
        load('sizing', sources.sizing);
        load('layout', sources.layout);
        const area = document.querySelector('#container');
        const { ViewSizingLayout } = modules.layout;
        const layout = new ViewSizingLayout(document.querySelector('#view'), area, ViewSizingLayout.controlsOf({
            OXC_1: { id: 'OXC_1', type: 'svg-ext-own_ctrl-repeat',
                sizing: { width: { unit: '%', value: 100 }, height: { unit: '%', value: 100 }, top: { unit: '%', value: 0 } } } }), {
            designed: { width: 1024, height: 768 }, scaled: false
        });
        layout.start();
        window.__layout = layout;
        await new Promise(resolve => setTimeout(resolve, 1500));     // settle: the loop is noticed after one round
        let changes = 0;
        new MutationObserver(list => { changes += list.length; }).observe(document.querySelector('#view'), { attributes: true, subtree: true });
        await new Promise(resolve => setTimeout(resolve, 500));
        return { changes };
    }, { sources });
    assert.equal(loaded.changes, 0, 'the view keeps its size once laid out');
    const s = await sizes(p);
    const b = await box(p, '#H-OXC_1');
    assert.ok(b.width >= s.clientWidth - 20 && b.width <= s.clientWidth + 3, `the control still fills the area (${b.width} / ${s.clientWidth})`);
});
