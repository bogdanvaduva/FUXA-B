// Controls sized in percent of the screen (docs/specs/027-percentage-sizing): the sizing rules
// (_helpers/control-sizing.ts) and the wiring in the model, the editor and the texts.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const app = path.join(__dirname, '../src/app');
const read = relative => fs.readFileSync(path.join(app, relative), 'utf8');

function load(relative) {
    const filename = path.join(app, relative);
    const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
    });
    assert.equal(diagnostics.length, 0);
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: () => ({}) }, { filename });
    return exports;
}

const sizing = load('_helpers/control-sizing.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const designed = { x: 10, y: 20, width: 900, height: 300 };

test('only the controls with a page element can be sized, with the TypeTag of their component', () => {
    const components = {
        'gauges/controls/repeater/repeater.component.ts': true,
        'gauges/controls/html-table/html-table.component.ts': true,
        'gauges/controls/html-chart/html-chart.component.ts': true,
        'gauges/controls/html-graph/html-graph.component.ts': true,
        'gauges/controls/html-iframe/html-iframe.component.ts': true,
        'gauges/controls/html-image/html-image.component.ts': true,
        'gauges/controls/html-video/html-video.component.ts': true,
        'gauges/controls/html-scheduler/html-scheduler.component.ts': true,
        'gauges/controls/html-recipe/html-recipe.component.ts': true,
        'gauges/controls/panel/panel.component.ts': true,
        'gauges/controls/html-button/html-button.component.ts': false,
        'gauges/controls/html-input/html-input.component.ts': false,
        'gauges/controls/html-select/html-select.component.ts': false,
        'gauges/controls/html-switch/html-switch.component.ts': false,
        'gauges/controls/slider/slider.component.ts': false,
        'gauges/controls/value/value.component.ts': false,
        'gauges/controls/pipe/pipe.component.ts': false,
        'gauges/controls/html-bag/html-bag.component.ts': false,
    };
    const tags = [];
    for (const [file, expected] of Object.entries(components)) {
        const tag = read(file).match(/static TypeTag = '([^']+)'/)[1];
        assert.equal(sizing.isSizable(tag), expected, `${file} (${tag})`);
        assert.equal(sizing.isSizable(tag + '-x'), expected, 'a type with a suffix');
        if (expected) {
            tags.push(tag);
        }
    }
    assert.deepEqual(plain(sizing.SIZABLE_TYPES).sort(), tags.sort());
    assert.equal(sizing.isSizable('svg-ext-shapes-rect'), false);
    assert.equal(sizing.isSizable(undefined), false);
});

test('percent sizes of the area, bounded by min and max; px dimensions stay as designed', () => {
    const s = { width: { unit: '%', value: 100, min: 320, max: 800 }, height: { unit: 'px', value: 0 } };
    assert.deepEqual(plain(sizing.resolveRect(s, designed, { width: 300, height: 500 })), { x: 10, y: 20, width: 320, height: 300 });
    assert.deepEqual(plain(sizing.resolveRect(s, designed, { width: 1280, height: 500 })), { x: 10, y: 20, width: 800, height: 300 });
    assert.deepEqual(plain(sizing.resolveRect(s, designed, { width: 600, height: 500 })), { x: 10, y: 20, width: 600, height: 300 });
    const half = { width: { unit: '%', value: 50 }, left: { unit: '%', value: 50 }, top: { unit: '%', value: 10 }, height: { unit: '%', value: 80 } };
    assert.deepEqual(plain(sizing.resolveRect(half, designed, { width: 390, height: 700 })), { x: 195, y: 70, width: 195, height: 560 });
    assert.deepEqual(plain(sizing.resolveRect(undefined, designed, { width: 390, height: 700 })), designed);
});

test('invalid values are dropped and named; no percent dimension means no sizing', () => {
    const s = {
        width: { unit: '%', value: 150 },
        height: { unit: '%', value: 60, min: 500, max: 100 },
        left: { unit: '%', value: 0 },
        top: { unit: '%', value: 'x' },
    };
    assert.deepEqual(plain(sizing.sizingErrors(s)).sort(), ['height.minmax', 'top.value', 'width.value']);
    assert.deepEqual(plain(sizing.normalizeSizing(s)), { left: { unit: '%', value: 0 } });
    assert.equal(sizing.normalizeSizing({ width: { unit: 'px', value: 10 } }), null);
    assert.equal(sizing.normalizeSizing(null), null);
    assert.equal(sizing.normalizeSizing({ width: { unit: '%', value: 0 } }), null, 'a width of 0 % is not valid');
    assert.deepEqual(plain(sizing.sizingErrors({ width: { unit: '%', value: 50, min: -1, max: 200000 } })).sort(), ['width.max', 'width.min']);
    assert.deepEqual(plain(sizing.normalizeSizing({ width: { unit: '%', value: 33.33333, min: 100 }, left: { unit: '%', value: 5, min: 3 } })),
        { width: { unit: '%', value: 33.33, min: 100 }, left: { unit: '%', value: 5 } }, 'rounded, no bounds on a position');
    assert.equal(sizing.hasPercent({ top: { unit: '%', value: 5 } }), true);
    assert.equal(sizing.hasPercent({ top: { unit: 'px', value: 5 } }), false);
});

test('the editor: changed pixels change the percentage, clamped pixels keep it', () => {
    const area = { width: 1000, height: 800 };
    const s = { width: { unit: '%', value: 50 }, left: { unit: '%', value: 10 } };
    // resized by the mouse to 600 px, moved to x 250
    assert.deepEqual(plain(sizing.syncSizing(s, { x: 250, y: 0, width: 600, height: 100 }, area)),
        { width: { unit: '%', value: 60 }, left: { unit: '%', value: 25 } });
    // unchanged
    assert.deepEqual(plain(sizing.syncSizing(s, { x: 100, y: 0, width: 500, height: 100 }, area)), plain(s));
    // 20 % with min 400: the designed pixels are 400, the value stays 20
    const clamped = { width: { unit: '%', value: 20, min: 400 } };
    assert.deepEqual(plain(sizing.syncSizing(clamped, { x: 0, y: 0, width: 400, height: 100 }, area)), plain(clamped));
    // wider than the view: limited to 100 %
    assert.equal(sizing.syncSizing(s, { x: 100, y: 0, width: 1500, height: 100 }, area).width.value, 100);
    assert.equal(sizing.syncSizing(undefined, { x: 0, y: 0, width: 1, height: 1 }, area), undefined);
    assert.notEqual(sizing.syncSizing(s, { x: 250, y: 0, width: 600, height: 100 }, area), s, 'a copy');
    assert.equal(s.width.value, 50);
});

test('translations and the extent of the view', () => {
    assert.equal(sizing.isTranslation({ a: 1, b: 0, c: 0, d: 1, e: 30, f: -5 }), true);
    assert.equal(sizing.isTranslation({ a: 0.7071, b: 0.7071, c: -0.7071, d: 0.7071, e: 0, f: 0 }), false);
    assert.equal(sizing.isTranslation({ a: 2, b: 0, c: 0, d: 1, e: 0, f: 0 }), false);
    assert.equal(sizing.isTranslation(null), false);
    assert.deepEqual(plain(sizing.contentExtent({ width: 390, height: 700 }, { width: 200, height: 300 },
        [{ x: 0, y: 0, width: 390, height: 400 }, { x: 0, y: 410, width: 390, height: 400.4 }])), { width: 390, height: 811 });
    assert.deepEqual(plain(sizing.contentExtent({ width: 390, height: 700 }, { width: 1020, height: 300 }, [])), { width: 1020, height: 700 });
});
