const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

// Runs the real LanguageService with a stub project, auth and localStorage.
function load(relative, imports = {}, globals = {}) {
    const filename = path.join(__dirname, '../src/app', relative);
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true }
    });
    const exports = {};
    vm.runInNewContext(outputText, { exports, console, ...globals, require: name => imports[name] || {} }, { filename });
    return exports;
}

const languageModel = load('_models/language.ts');

function setup({ loaded = true, stored, userLanguage, username = 'op' } = {}) {
    const store = new Map();
    if (stored) store.set(`currentLanguage-${username}`, JSON.stringify(stored));
    const localStorage = {
        getItem: key => store.has(key) ? store.get(key) : null,
        setItem: (key, value) => store.set(key, value)
    };
    const listeners = [];
    const project = {
        languages: { default: { id: 'EN', name: 'English' }, options: [{ id: 'RO', name: 'Română' }] },
        texts: [{ id: 't1', name: 'start', value: 'Start', translations: { RO: 'Pornire' } }]
    };
    const projectService = {
        data: loaded ? project : null,
        onLoadHmi: { subscribe: fn => listeners.push(fn) },
        getLanguages() { return this.data ? this.data.languages : null; },
        getTexts() { return this.data ? this.data.texts : null; }
    };
    class BehaviorSubject { constructor(v) { this.value = v; } next(v) { this.value = v; } }
    const { LanguageService } = load('_services/language.service.ts', {
        '@angular/core': { Injectable: () => () => {} },
        'rxjs': { BehaviorSubject },
        '../_models/language': languageModel,
        '../users/user-edit/user-edit.component': {
            UserInfo: class { constructor(info) { this.languageId = info?.languageId; } }
        }
    }, { localStorage });
    const authService = { getUser: () => ({ username, info: userLanguage ? { languageId: userLanguage } : undefined }) };
    const service = new LanguageService(projectService, authService);
    return { service, project, projectService, store, emitLoad: () => listeners.forEach(fn => fn(true)) };
}

test('a service created after the project was loaded still translates', () => {
    const { service } = setup({ loaded: true, stored: { id: 'RO', name: 'Română' } });
    assert.equal(service.languageConfig.currentLanguage.id, 'RO');
    assert.equal(service.getTranslation('@start'), 'Pornire');
});

test('a service created before the project loads picks it up on load', () => {
    const { service, projectService, project, emitLoad } = setup({ loaded: false, stored: { id: 'RO', name: 'Română' } });
    assert.equal(service.languageConfig, undefined);
    projectService.data = project;
    emitLoad();
    assert.equal(service.getTranslation('@start'), 'Pornire');
});

test('the language of the user applies when nothing was chosen in the header', () => {
    const { service, store } = setup({ userLanguage: 'RO' });
    assert.equal(service.languageConfig.currentLanguage.id, 'RO');
    assert.equal(service.getTranslation('@start'), 'Pornire');
    assert.equal(store.size, 0, 'loading does not store a choice');
});

test('a language chosen in the header wins over the user language and is remembered', () => {
    const { service, store } = setup({ userLanguage: 'RO' });
    service.setCurrentLanguage({ id: 'EN', name: 'English' });
    assert.equal(service.getTranslation('@start'), 'Start');
    assert.equal(JSON.parse(store.get('currentLanguage-op')).id, 'EN');
});

test('a stored language that no longer exists falls back to the default', () => {
    const { service } = setup({ stored: { id: 'Ro', name: 'old' } });
    assert.equal(service.languageConfig.currentLanguage.id, 'EN');
    assert.equal(service.getTranslation('@start'), 'Start');
});

test('texts added or edited after load are translated without a reload', () => {
    const { service, project } = setup({ stored: { id: 'RO', name: 'Română' } });
    project.texts.push({ id: 't2', name: 'stop', value: 'Stop', translations: { RO: 'Oprire' } });
    project.texts[0].translations.RO = 'Porneşte';
    assert.equal(service.getTranslation('@stop'), 'Oprire');
    assert.equal(service.getTranslation('@start'), 'Porneşte');
});

test('unknown keys and plain text are not translated', () => {
    const { service } = setup();
    assert.equal(service.getTranslation('start'), null);
    assert.equal(service.getTranslation('@missing'), null);
    assert.equal(service.getTranslation(undefined), null);
});
