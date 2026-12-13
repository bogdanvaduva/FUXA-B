// docs/specs/005-daq-project-connection: the DAQ settings "Use the project's connection"
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const APP = path.join(__dirname, '../src/app');

function loadModel() {
    const filename = path.join(APP, '_models/settings.ts');
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    });
    const exports = {};
    vm.runInNewContext(outputText, { exports, console, require: () => ({}) }, { filename });
    return exports;
}

const template = fs.readFileSync(path.join(APP, 'editor/app-settings/app-settings.component.html'), 'utf8');
const postgresBlock = template.slice(template.indexOf(`*ngSwitchCase="'postgresql'"`), template.indexOf('*ngSwitchCase="influxDB18"'));

test('the option is kept by the model and is a change of the settings', () => {
    const { DaqStore } = loadModel();
    const stored = new DaqStore({ type: 'postgresql', tableName: 'data', useProjectConnection: true });
    assert.equal(stored.useProjectConnection, true);
    assert.equal(new DaqStore({ type: 'postgresql', tableName: 'data' }).useProjectConnection, false);
    assert.equal(stored.isEquals(new DaqStore({ type: 'postgresql', tableName: 'data' })), false);
    assert.equal(stored.isEquals(new DaqStore({ type: 'postgresql', tableName: 'data', useProjectConnection: true })), true);
});

test('the option can be turned on only with a PostgreSQL project storage (AC-1)', () => {
    assert.match(postgresBlock, /\[\(ngModel\)\]="settings\.daqstore\.useProjectConnection"/);
    assert.match(postgresBlock, /\[disabled\]="!settings\.daqstore\.useProjectConnection && !isPrjStoragePostgres\(\)"/);
    assert.match(postgresBlock, /app-settings-daqstore-project-connection-sqlite/);
    const component = fs.readFileSync(path.join(APP, 'editor/app-settings/app-settings.component.ts'), 'utf8');
    assert.match(component, /isPrjStoragePostgres\(\): boolean \{\s*return this\.prjStorageCurrent\?\.type === 'postgres';/);
});

test('with the option on only the table name is shown (AC-2)', () => {
    const fields = ['url', 'database', 'schema', 'credentials.username', 'credentials.password', 'tableName'];
    for (const field of fields) {
        const at = postgresBlock.indexOf(`[(ngModel)]="settings.daqstore.${field}"`);
        assert.ok(at > 0, field);
        const fieldDiv = postgresBlock.lastIndexOf('<div', at);
        const hidden = postgresBlock.slice(fieldDiv, at).includes('*ngIf="!settings.daqstore.useProjectConnection"');
        assert.equal(hidden, field !== 'tableName', field);
    }
});

test('every new text has an English translation', () => {
    const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/assets/i18n/en.json'), 'utf8'));
    for (const key of ['dlg.app-settings-daqstore-project-connection', 'dlg.app-settings-daqstore-project-connection-sqlite',
        'dlg.app-settings-daqstore-project-connection-fallback']) {
        assert.ok(en[key], key);
    }
});
