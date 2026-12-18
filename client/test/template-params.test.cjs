const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

// spec 030: the pure helpers of the template parameters of a Panel. The content view is designed
// with names ('@p1'), an instance fills them with a tag, a value or an item field.
function loadTemplateParams() {
    const filename = path.join(__dirname, '../src/app/_helpers/template-params.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
    });
    assert.equal(result.diagnostics.length, 0);
    // the kind enum as it is written in the model
    const templateParamKind = { tag: 'tag', value: 'value', item: 'item' };
    const requireStub = id => {
        if (id.includes('_models/hmi')) {
            return { TemplateParamKind: templateParamKind };
        }
        return {};
    };
    const exports = {};
    // this realm (not vm.runInNewContext): the returned objects keep the local prototypes
    new Function('exports', 'require', result.outputText)(exports, requireStub);
    return exports.TemplateParams;
}

const TemplateParams = loadTemplateParams();
const kind = { tag: 'tag', value: 'value', item: 'item' };
const values = (params, inherited, getTag, source) => TemplateParams.values(params, inherited, getTag, source);

test('a tag parameter becomes a tag entry, resolved with the tag lookup', () => {
    const tags = { t_1: { id: 't_1', name: 'Level', value: 12 } };
    const result = values([{ name: '@p1', kind: kind.tag, variableId: 't_1' }], null, id => tags[id]);
    assert.equal(result['@p1'].id, 't_1');
    assert.equal(result['@p1'].name, 'Level');
    assert.equal(result['@p1'].value, 12);
});

test('a tag id without a tag keeps the key (name = id, value present)', () => {
    const result = values([{ name: 'p1', kind: kind.tag, variableId: 't_x' }]);
    assert.equal(result['@p1'].id, 't_x');
    assert.equal(result['@p1'].name, 't_x');
    assert.ok('value' in result['@p1']);
});

test('a value parameter is its text', () => {
    assert.deepEqual(values([{ name: '@label', kind: kind.value, value: 'Tank 1' }]), { '@label': 'Tank 1' });
});

test('an item parameter takes the field of the hosting view/item', () => {
    assert.deepEqual(values([{ name: '@title', kind: kind.item, variableId: '@name' }], { '@name': 'PMP_1' }),
        { '@name': 'PMP_1', '@title': 'PMP_1' });
});

test('inherited values are kept and a parameter of the same name wins', () => {
    const inherited = { '@name': 'PMP_1', '@site': 'A' };
    const result = values([{ name: '@name', kind: kind.value, value: 'fixed' }], inherited);
    assert.equal(result['@name'], 'fixed');
    assert.equal(result['@site'], 'A');
    assert.equal(inherited['@name'], 'PMP_1', 'the inherited map is not changed');
});

test('with the inherited values off, an item parameter still reads the source', () => {
    const source = { '@name': 'PMP_1' };
    assert.deepEqual(values([{ name: '@title', kind: kind.item, variableId: 'name' }], null, null, source),
        { '@title': 'PMP_1' });
});

test('empty or incomplete parameters are ignored, a name without @ is normalized', () => {
    assert.deepEqual(values([
        { name: 'label', kind: kind.value, value: 'x' },
        { name: '', kind: kind.value, value: 'y' },
        { name: '@t', kind: kind.tag },
        { name: '@v', kind: kind.value, value: '' }
    ]), { '@label': 'x' });
});

test('null parameters and null inherited values do not throw', () => {
    assert.deepEqual(values(null, null), {});
    assert.deepEqual(values(null, { '@a': 1 }), { '@a': 1 });
    assert.deepEqual(values([{ name: '@b', kind: kind.value, value: 2 }], null), { '@b': 2 });
});

test('the tag mapping of the content view holds only the tag parameters', () => {
    const mapping = TemplateParams.toMapping([
        { name: '@p1', kind: kind.tag, variableId: 't_1', value: '0' },
        { name: '@label', kind: kind.value, value: 'Tank 1' },
        { name: '@title', kind: kind.item, variableId: '@name' },
        { name: '@p2', kind: kind.tag }
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(mapping)), [
        { from: { variableId: '@p1' }, to: { variableId: 't_1', variableValue: '0' } }
    ]);
});

test('the legacy mapping rows are read as parameters', () => {
    const params = TemplateParams.fromMapping([
        { from: { variableId: '@p1' }, to: { variableId: 't_1', variableValue: '0' } },
        { from: { variableId: '@label' }, to: { variableValue: 'Tank 1' } },
        { from: {}, to: { variableValue: 'x' } },
        { from: { variableId: '@empty' }, to: {} }
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(params)), [
        { name: '@p1', kind: 'tag', variableId: 't_1', value: '0' },
        { name: '@label', kind: 'value', value: 'Tank 1' }
    ]);
});

test('the template library is the views that declare an interface', () => {
    const views = [
        { id: 'v1', name: 'Detail', property: { parameters: [{ name: '@p1' }] } },
        { id: 'v2', name: 'Plain' },
        { id: 'v3', name: 'Empty', property: { parameters: [] } },
        { id: 'v4', name: 'Other', property: { parameters: [{ name: '@site' }] } }
    ];
    assert.deepEqual(TemplateParams.templates(views).map(v => v.id), ['v1', 'v4']);
    assert.deepEqual(TemplateParams.templates(null), []);
});

test('the placeholders of a view are every @name used in its items', () => {
    const view = { items: {
        a: { property: { variableId: '@p1', text: '@label' } },
        b: { property: { events: [{ actoptions: { variableId: '@p1' } }] } }
    } };
    assert.deepEqual(TemplateParams.viewPlaceholders(view), ['@label', '@p1']);
    assert.deepEqual(TemplateParams.viewPlaceholders(null), []);
});

test('the declared parameters of a view are part of its placeholders', () => {
    const view = {
        items: { a: { property: { variableId: '@p1' } } },
        property: { parameters: [{ name: 'level' }, { name: '@site' }] }
    };
    assert.deepEqual(TemplateParams.viewPlaceholders(view), ['@level', '@p1', '@site']);
    assert.equal(TemplateParams.declared(view).length, 2);
    assert.deepEqual(TemplateParams.declared(null), []);
});

test('missing declared parameters are added with their default', () => {
    const declared = [
        { name: '@p1', default: '0' },
        { name: '@label', default: 'Tank' },
        { name: '@site' }
    ];
    const params = TemplateParams.syncDeclared([{ name: '@p1', kind: kind.tag, variableId: 't_1' }], declared);
    assert.equal(params.length, 3);
    assert.equal(params[0].variableId, 't_1', 'an existing parameter is kept');
    assert.deepEqual(JSON.parse(JSON.stringify(params[1])), { name: '@label', kind: 'value', value: 'Tank', variableId: null });
    assert.equal(params[2].value, null);
    assert.deepEqual(JSON.parse(JSON.stringify(TemplateParams.syncDeclared(params, declared))), JSON.parse(JSON.stringify(params)), 'idempotent');
});

test('a required declared parameter is missing until a parameter fills it', () => {
    const declared = [{ name: '@p1', required: true }, { name: '@site', required: true }, { name: '@note' }];
    assert.deepEqual(TemplateParams.missingRequired([], declared), ['@p1', '@site']);
    assert.deepEqual(TemplateParams.missingRequired([{ name: 'p1', kind: kind.tag, variableId: 't_1' }], declared), ['@site']);
    assert.deepEqual(TemplateParams.missingRequired([
        { name: '@p1', kind: kind.tag, variableId: 't_1' },
        { name: '@site', kind: kind.item, variableId: '@name' }
    ], declared), []);
    assert.deepEqual(TemplateParams.missingRequired([
        { name: '@p1', kind: kind.tag },
        { name: '@site', kind: kind.value, value: '' }
    ], declared), ['@p1', '@site'], 'an empty target does not count');
});
