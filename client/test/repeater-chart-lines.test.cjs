// A chart (or graph) inside a Repeater item: its '@' lines are the tags of the item (a row of a DB query with a
// 'tags' column holding the device's tag list), as the '@' binding of a gauge in the same item.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const app = path.join(__dirname, '../src/app');

function loadRepeaterUtils() {
    const filename = path.join(app, '_models/repeater.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    });
    const exports = {};
    vm.runInNewContext(result.outputText, { exports, console, require: () => ({}) }, { filename });
    return exports.RepeaterUtils;
}

const RepeaterUtils = loadRepeaterUtils();

// a row of the PMP query: SELECT d.id, d.name AS device, d.tagList AS tags ... (tagList is JSON text)
const row = {
    id: 'd_1',
    device: 'PMP_Ariesului',
    tags: JSON.stringify({ PR: { id: 't_pr1', value: 3.2 }, Q: { id: 't_q1', value: 12 } }),
};

test('a chart line names the tag by path or by tag name', () => {
    assert.equal(RepeaterUtils.getItemTagId(row, '@tags.PR'), 't_pr1');
    assert.equal(RepeaterUtils.getItemTagId(row, '@PR'), 't_pr1', 'the tag named PR in the tags column');
    assert.equal(RepeaterUtils.getItemTagId(row, '@Q'), 't_q1');
    assert.equal(RepeaterUtils.getItemTagId(row, '@tags.PR.value'), 't_pr1');
});

test('names that are not tags of the item resolve to nothing', () => {
    assert.equal(RepeaterUtils.getItemTagId(row, '@device'), null, 'a field that is not a tag');
    assert.equal(RepeaterUtils.getItemTagId(row, '@TEMP'), null);
    assert.equal(RepeaterUtils.getItemTagId(row, 't_pr1'), null, 'a fixed tag is no placeholder');
    assert.equal(RepeaterUtils.getItemTagId(row, '@'), null);
    assert.equal(RepeaterUtils.getItemTagId(null, '@PR'), null);
    assert.equal(RepeaterUtils.getItemTagId('text', '@PR'), null);
});

test('an object column works as well as JSON text', () => {
    const item = { id: 'd_2', tagList: { PR: { id: 't_pr2', value: 1 } } };
    assert.equal(RepeaterUtils.getItemTagId(item, '@PR'), 't_pr2');
    assert.equal(RepeaterUtils.getItemTagId(item, '@tagList.PR'), 't_pr2');
});

test('the Repeater gives the resolved lines to the chart it creates for each item', () => {
    const repeater = fs.readFileSync(path.join(app, 'gauges/controls/repeater/repeater.component.ts'), 'utf8');
    assert.match(repeater, /const itemSignals = this\.resolveItemSignals\(gaugeManager\.getBindSignals\(template\), item\)/);
    assert.match(repeater, /initRepeaterGauge\([^;]*itemSignals,\s*RepeaterComponent\.getPlaceholderValues\(item\)\)/s);
    assert.match(repeater, /RepeaterUtils\.getItemTagId\(item, signal\)/);

    const manager = fs.readFileSync(path.join(app, 'gauges/gauges.component.ts'), 'utf8');
    // the chart lines use the item's tags, and the chart is registered for their values
    assert.match(manager, /targetSignalsId\[signalId\] = itemSignals\?\.\[signalId\] \?\? tag\?\.id \?\? signalId;/);
    assert.match(manager, /this\.initElementAdded\(ga, res, ref, isview, parent, undefined, undefined, visibility, itemSignals, itemValues\)/);
    assert.match(manager, /getBindSignals\(ga\) \|\| \[\]\)\.map\(id => itemSignals\?\.\[id\] \?\? id\)/);
});

test('a view opened from a Repeater item (button, click) resolves its chart lines to that item', () => {
    const view = fs.readFileSync(path.join(app, 'fuxa-view/fuxa-view.component.ts'), 'utf8');
    // the item fields come as placeholder values ('@tags' -> JSON of the tags), the same lookup as in the Repeater
    assert.match(view, /const itemSignals = this\.placeholderSignals\(items\[key\]\);/);
    assert.match(view, /initElementAdded\(items\[key\], [^;]*visibility, itemSignals\)/);
    assert.match(view, /\}, itemSignals\);/, 'the live values of the resolved tags reach the chart');
    assert.match(view, /RepeaterUtils\.getItemTagId\(item, signal\)/);
    const manager = fs.readFileSync(path.join(app, 'gauges/gauges.component.ts'), 'utf8');
    assert.match(manager, /this\.getBindSignals\(ga, sourceDeviceTags\)\?\.map\(id => itemSignals\?\.\[id\] \?\? id\)/);
});

test('the placeholder values of the opened view find the tag as in the item', () => {
    // fuxa-view strips the '@' of the placeholder keys and asks RepeaterUtils.getItemTagId
    const values = { '@id': 'd_1', '@device': 'PMP_A', '@tags': JSON.stringify({ PR: { id: 't_pr1', value: 3 } }) };
    const item = {};
    Object.keys(values).forEach(key => item[key.substring(1)] = values[key]);
    assert.equal(RepeaterUtils.getItemTagId(item, '@PR'), 't_pr1');
    assert.equal(RepeaterUtils.getItemTagId(item, '@tags.PR'), 't_pr1');
});

test('chart title and line labels written as @TextID show the project text', () => {
    const manager = fs.readFileSync(path.join(app, 'gauges/gauges.component.ts'), 'utf8');
    assert.match(manager, /const translate = \(text: string\) => this\.languageService\?\.getTranslation\(text\) \?\? text;/);
    assert.match(manager, /title: translate\(chart\.name\)/);
    assert.match(manager, /gauge\.addLine\(sigid, sigProperty\.name, \{ \.\.\.line, label: translate\(line\.label\) \}/);
    assert.match(manager, /@Optional\(\) private languageService\?: LanguageService/);
});
