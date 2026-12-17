// Gauge option "Needle and value in zone color" (colorByZone): the needle and the value text take the color of
// the zone holding the value. gauge.setOptions() puts the pointer color back on the needle, and a window resize
// redraws through it: the needle turned to the pointer color while the text kept the zone color.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function loadComponent(GaugeClass) {
    const filename = path.join(__dirname, '../src/app/gui-helpers/ngx-gauge/ngx-gauge.component.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const decorator = () => () => {};
    const imports = {
        '@angular/core': { Component: decorator, Input: decorator, ViewChild: decorator, HostListener: decorator },
        './gaugeOptions': { GaugeOptions: class {}, GaugeType: { Gauge: 'gauge', Zones: 'zones', Donut: 'donut' } },
        '../../_helpers/utils': { Utils: { toFloatOrNumber: v => Number(v) } },
        'rxjs': { Subject: class { next() {} complete() {} }, interval: () => ({ pipe: () => ({ subscribe() {} }) }), take: () => {}, takeUntil: () => {} },
    };
    const exports = {};
    vm.runInNewContext(result.outputText, { exports, console, Gauge: GaugeClass, Donut: GaugeClass, require: id => imports[id] || {} }, { filename });
    return exports.NgxGaugeComponent;
}

/** the part of gauge.js the component uses: setOptions copies the pointer options onto the needle */
class FakeGauge {
    constructor(canvas) {
        this.canvas = canvas;
        this.gp = [{ options: {} }];
        this.drawn = [];
        this.ctx = { canvas, clearRect() {} };
    }
    setTextField() {}
    setOptions(options) { this.gp[0].options = { ...options.pointer }; }
    set(value) { this.value = value; }
    render() { this.drawn.push(this.gp[0].options.color); }
}

function createGauge() {
    const NgxGaugeComponent = loadComponent(FakeGauge);
    const component = new NgxGaugeComponent();
    const parent = { clientWidth: 200, clientHeight: 160 };
    component.canvas = { nativeElement: { parentNode: parent, width: 0, height: 0 } };
    component.gaugetext = { nativeElement: { style: {} } };
    component.options = {
        minValue: 0, maxValue: 10, fontSize: 18, textFilePosition: 30, animationSpeed: 40,
        pointer: { color: '#ff0000', length: 0.6, strokeWidth: 0.03 },
        colorByZone: true,
        staticZones: [
            { min: 0, max: 1, strokeStyle: '#e33' },
            { min: 1, max: 4, strokeStyle: '#8c4' },
            { min: 4, max: 8, strokeStyle: '#fd0' },
            { min: 8, max: 10, strokeStyle: '#e33' },
        ],
    };
    component.onResize(null);           // first call creates the gauge
    return component;
}

test('the needle keeps the zone color after a window resize', () => {
    const component = createGauge();
    component.setValue(3.2);
    assert.equal(component.gauge.gp[0].options.color, '#8c4');
    assert.equal(component.gaugetext.nativeElement.style.color, '#8c4');

    component.gauge.drawn = [];
    component.onResize(null);
    assert.equal(component.gauge.gp[0].options.color, '#8c4', 'needle in the zone color after the resize');
    assert.equal(component.gaugetext.nativeElement.style.color, '#8c4', 'text in the zone color after the resize');
    assert.deepEqual(component.gauge.drawn, ['#8c4'], 'drawn once, in the zone color');

    component.resize(120, 150);         // percent sizing (spec 027) resizes through here
    assert.equal(component.gauge.gp[0].options.color, '#8c4');
});

test('options set again keep the zone color; without colorByZone the pointer color is used', () => {
    const component = createGauge();
    component.setValue(6);
    component.setOptions(component.options);
    assert.equal(component.gauge.gp[0].options.color, '#fd0');
    assert.equal(component.gaugetext.nativeElement.style.color, '#fd0');

    component.setOptions({ ...component.options, colorByZone: false });
    component.onResize(null);
    assert.equal(component.gauge.gp[0].options.color, '#ff0000');
    assert.equal(component.gaugetext.nativeElement.style.color, '#ff0000');
});
