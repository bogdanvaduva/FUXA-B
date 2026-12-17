// spec 029 (ADR-005): the Plugins page offers Update for a plugin installed at an older major version
// (the report chart plugin moved from chart.js 2 to chart.js 4)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const file = relative => path.join(__dirname, '../src/app', relative);
const source = relative => fs.readFileSync(file(relative), 'utf8');

function load(relative) {
    const { outputText } = ts.transpileModule(source(relative), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    });
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: () => ({}) });
    return exports;
}

const actions = load('_helpers/plugin-actions.ts');

test('Install is enabled for a missing dynamic plugin and for an outdated one, never for an up-to-date one', () => {
    assert.equal(actions.pluginInstallEnabled({ dinamic: true, current: '' }), true);
    assert.equal(actions.pluginInstallEnabled({ dinamic: true, current: '4.5.1', outdated: false }), false);
    assert.equal(actions.pluginInstallEnabled({ dinamic: true, current: '2.9.4', outdated: true }), true);
    assert.equal(actions.pluginInstallEnabled({ dinamic: true, current: '2.9.4', outdated: true, working: true }), false);
    assert.equal(actions.pluginInstallEnabled({ dinamic: false, current: '' }), false);
    assert.equal(actions.pluginNeedsUpdate({ current: '2.9.4', outdated: true }), true);
    assert.equal(actions.pluginNeedsUpdate({ current: '', outdated: true }), false);
});

test('the card shows Update and the note for an outdated plugin, and reloads the list after a chart plugin install', () => {
    const html = source('plugins/plugins-list/plugins-list.component.html');
    assert.match(html, /needsUpdate\(plugin\)[^]*'dlg\.plugins-outdated' \| translate/);
    assert.match(html, /'dlg\.plugins-update' \| translate/);
    const component = source('plugins/plugins-list/plugins-list.component.ts');
    assert.match(component, /return !pluginInstallEnabled\(plugin\);/);
    assert.match(component, /plugin\.group === CHART_REPORT_GROUP\)[^]*this\.loadPlugins\(\)/);
    assert.equal(actions.CHART_REPORT_GROUP, 'chart-report');
    for (const lang of ['en', 'ro']) {
        const i18n = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n', lang + '.json'), 'utf8'));
        assert.ok(i18n['dlg.plugins-update'], lang + ' dlg.plugins-update');
        assert.match(i18n['dlg.plugins-outdated'], /\{\{version\}\}/, lang + ' dlg.plugins-outdated');
    }
});
