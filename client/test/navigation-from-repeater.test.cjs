const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

// Load SidenavComponent with every import stubbed: only the pure static
// row->NaviItem mapping of spec 010 is exercised.
function loadSidenavComponent() {
    const filename = path.join(__dirname, '../src/app/sidenav/sidenav.component.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    const decorator = () => () => {};
    const angular = { Component: decorator, Injectable: decorator, Input: decorator, Output: decorator };
    const anyStub = new Proxy(function () {}, {
        get: (target, prop) => prop === Symbol.toPrimitive ? () => '' : anyStub,
        apply: () => anyStub
    });
    class NaviItem { }
    class NavigationSettings {
        constructor() {
            this.bkcolor = '#F4F5F7';
            this.fgcolor = '#1D1D1D';
        }
    }
    const hmiStub = {
        NaviItem,
        NavigationSettings,
        LayoutSettings: class {},
        LinkType: { address: '[link]', alarms: '[alarms]' },
        NaviItemType: {
            icon: 'item.navtype-icons',
            text: 'item.navtype-text',
            block: 'item.navtype-icons-text-block',
            inline: 'item.navtype-icons-text-inline'
        }
    };
    const utils = {
        getEnumKey: (enumObj, value) => Object.keys(enumObj).find(key => enumObj[key] === value),
        getShortGUID: () => 'guid'
    };
    const repeaterStub = { RepeaterUtils: { getItems: () => ({ subscribe: () => {} }) } };
    const requireStub = id => {
        if (id === '@angular/core') {
            return angular;
        }
        if (id.includes('_models/hmi')) {
            return hmiStub;
        }
        if (id.includes('_helpers/utils')) {
            return { Utils: utils };
        }
        if (id.includes('_models/repeater')) {
            return repeaterStub;
        }
        return anyStub;
    };
    const exports = {};
    vm.runInNewContext(result.outputText, { exports, console, require: requireStub }, { filename });
    return exports.SidenavComponent;
}

const SidenavComponent = loadSidenavComponent();
// values produced inside the vm context have foreign prototypes: compare by JSON
const eq = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));
const views = [
    { id: 'v_map', name: 'Map' },
    { id: 'v_main', name: 'MainView' },
    { id: 'v_bazine', name: 'Bazine' }
];
const map = rows => SidenavComponent.mapRepeaterRowsToNavItems(rows, views);

test('canonical columns map to the full NaviItem option set', () => {
    const items = map([{
        id: 'n1', text: 'Bazine', view: 'v_bazine', link: '', icon: 'water_drop',
        image: '', permission: 258, permissionroles: { show: ['op'], enabled: ['op', 'admin'] }
    }]);
    assert.equal(items.length, 1);
    const [item] = items;
    assert.equal(item.id, 'n1');
    assert.equal(item.text, 'Bazine');
    assert.equal(item.view, 'v_bazine');
    assert.equal(item.icon, 'water_drop');
    assert.equal(item.permission, 258);
    eq(item.permissionRoles, { show: ['op'], enabled: ['op', 'admin'] });
});

test('aliases and casing map the same way (label, url, parent_id)', () => {
    const items = map([
        { ID: 10, LABEL: 'Presiuni', VIEW: 'MainView', ICON_NAME: 'gauge' },
        { id: 11, parent_id: 10, name: 'Bazine', page: 'Bazine' },
        { id: 12, parentId: 10, title: 'Ext', view: '[link]', url: 'https://example.org' }
    ]);
    assert.equal(items.length, 1);
    assert.equal(items[0].id, '10');
    assert.equal(items[0].text, 'Presiuni');
    assert.equal(items[0].view, 'v_main', 'view name resolves to the view id');
    assert.equal(items[0].icon, 'gauge');
    assert.equal(items[0].children.length, 2);
    assert.equal(items[0].children[0].text, 'Bazine');
    assert.equal(items[0].children[0].view, 'v_bazine');
    assert.equal(items[0].children[1].link, 'https://example.org');
});

test('special views and unknown views pass through unchanged', () => {
    const items = map([
        { text: 'Alarms', view: '[alarms]' },
        { text: 'Link', view: '[link]', link: 'https://x' },
        { text: 'Unknown', view: 'NoSuchView' },
        { text: 'Caption', view: ' x_1 ' }
    ]);
    eq(items.map(i => i.view), ['[alarms]', '[link]', 'NoSuchView', 'x_1']);
    assert.equal(items[0].link, '');
});

test('permissionRoles accepts a JSON string and a comma-separated role list', () => {
    const items = map([
        { text: 'A', view: 'Map', permissionroles: '{"show":[],"enabled":["admin"]}' },
        { text: 'B', view: 'Map', roles: 'op, admin' },
        { text: 'C', view: 'Map', role: 'viewer' },
        { text: 'D', view: 'Map', permission: '4' }
    ]);
    eq(items[0].permissionRoles, { show: [], enabled: ['admin'] });
    eq(items[1].permissionRoles, { show: [], enabled: ['op', 'admin'] });
    eq(items[2].permissionRoles, { show: [], enabled: ['viewer'] });
    assert.equal(items[3].permission, 4, 'numeric permission strings are parsed');
});

test('hierarchy: orphans, self-parents and cycles become top-level, grandchildren promote', () => {
    const items = map([
        { id: 'a', text: 'A' },
        { id: 'b', parent: 'a', text: 'B' },
        { id: 'c', parent: 'b', text: 'C' },
        { id: 'orphan', parent: 'missing', text: 'Orphan' },
        { id: 'self', parent: 'self', text: 'Self' },
        { id: 'x', parent: 'y', text: 'X' },
        { id: 'y', parent: 'x', text: 'Y' }
    ]);
    const texts = items.map(i => i.text);
    eq(texts, ['A', 'Orphan', 'Self', 'X', 'Y']);
    eq(items[0].children.map(c => c.text), ['B', 'C'], 'grandchild C sits under the root A');
});

test('a nested children column maps recursively', () => {
    const items = map([{
        id: 'p', text: 'Parent', view: 'MainView',
        children: [{ text: 'Child', view: 'Map', icon: 'home' }]
    }]);
    assert.equal(items[0].children.length, 1);
    assert.equal(items[0].children[0].text, 'Child');
    assert.equal(items[0].children[0].view, 'v_map');
    assert.equal(items[0].children[0].icon, 'home');
});

test('malformed input never throws: non-object rows skipped, non-array handled', () => {
    eq(map(null), []);
    eq(map(undefined), []);
    const items = map([null, 'str', 42, ['arr'], { text: 'Ok', view: 'Map' }, undefined]);
    assert.equal(items.length, 1);
    assert.equal(items[0].text, 'Ok');
    const single = map({ text: 'Single', view: 'Map' });
    assert.equal(single.length, 1);
    assert.equal(single[0].view, 'v_map');
});
