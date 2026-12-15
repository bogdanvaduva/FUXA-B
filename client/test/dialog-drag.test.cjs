// Every dialog can be moved (docs/specs/024-draggable-dialogs): what a press may hold, the dialog stays on
// screen, and every dialog template has something to hold.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const appDir = path.join(__dirname, '../src/app');

function load(relative) {
    const filename = path.join(appDir, relative);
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

const drag = load('_helpers/dialog-drag.ts');
// objects made in the vm context have its prototypes: compare plain copies
const plain = value => JSON.parse(JSON.stringify(value));

// A tiny element tree: selectors are matched by a list of "tokens" (tag, .class, [attr]) per element.
function el(tokens, parent = null) {
    const node = { tokens, parent };
    const matchOne = selector => {
        selector = selector.trim();
        if (selector === 'a[href]') {
            return tokens.includes('a') && tokens.includes('[href]');
        }
        return tokens.includes(selector);
    };
    node.matches = selector => selector.split(',').some(matchOne);
    node.closest = selector => {
        for (let n = node; n; n = n.parent) {
            if (n.matches(selector)) {
                return n;
            }
        }
        return null;
    };
    node.contains = other => {
        for (let n = other; n; n = n.parent) {
            if (n === node) {
                return true;
            }
        }
        return false;
    };
    return node;
}

function dialog() {
    const container = el(['mat-dialog-container', '.mat-mdc-dialog-container']);
    const inner = el(['div', '.mdc-dialog__container'], container);
    const surface = el(['div', '.mat-mdc-dialog-surface'], inner);
    const host = el(['app-tag-options', '.mat-mdc-dialog-component-host'], surface);
    const root = el(['div', '.container'], host);
    const title = el(['h1', '[mat-dialog-title]', '.mat-mdc-dialog-title'], root);
    const titleText = el(['span'], title);
    const titleButton = el(['button'], title);
    const titleIcon = el(['mat-icon'], titleButton);
    const content = el(['div', '[mat-dialog-content]', '.mat-mdc-dialog-content'], root);
    const field = el(['input'], content);
    const empty = el(['div'], content);
    const closeBar = el(['a', '.dialog-modal-close'], root);
    const closeIcon = el(['i', '.material-icons'], closeBar);
    return { container, inner, surface, host, root, title, titleText, titleButton, titleIcon, content, field, empty, closeBar, closeIcon };
}

test('a press on the title, the close bar or the container frame holds the dialog', () => {
    const d = dialog();
    assert.equal(drag.findHandle(d.title), d.title);
    assert.equal(drag.findHandle(d.titleText), d.title);
    assert.equal(drag.findHandle(d.closeBar), d.closeBar);
    assert.equal(drag.findHandle(d.container), d.container);
    assert.equal(drag.findHandle(d.inner), d.inner);
    assert.equal(drag.findHandle(d.surface), d.surface);
    // the uncovered edge of the dialog component's host (a press on the host itself)
    assert.equal(drag.findHandle(d.host), d.host);
});

test('never by its content, nor by a control inside a handle, nor outside a dialog', () => {
    const d = dialog();
    for (const target of [d.root, d.content, d.field, d.empty, d.titleButton, d.titleIcon, d.closeIcon]) {
        assert.equal(drag.findHandle(target), null);
    }
    const outside = el(['h1', '[mat-dialog-title]'], el(['div']));
    assert.equal(drag.findHandle(outside), null);
    assert.equal(drag.findHandle(el(['div', '.mat-mdc-dialog-surface'])), null);
    assert.equal(drag.findHandle(null), null);
    assert.equal(drag.findHandle({}), null);
});

test('a dialog always keeps 48 px on screen', () => {
    const box = { left: 0, top: 0, width: 400, height: 300 };
    const at = (left, top) => plain(drag.clampPosition(Object.assign({}, box, { left, top }), 1280, 800));
    assert.deepEqual(at(100, 50), { left: 100, top: 50 });
    assert.deepEqual(at(-5000, -5000), { left: 48 - 400, top: 0 });
    assert.deepEqual(at(5000, 5000), { left: 1280 - 48, top: 800 - 48 });
    // larger than the window: still reachable by its top-left part
    assert.deepEqual(plain(drag.clampPosition({ left: -2000, top: 10, width: 2000, height: 2000 }, 360, 640)), { left: 48 - 2000, top: 10 });
    // a window smaller than the kept part: the dialog still covers it, its top never above 0
    assert.deepEqual(plain(drag.clampPosition({ left: 30, top: 30, width: 400, height: 300 }, 20, 20)), { left: -28, top: 0 });
    assert.equal(drag.KEEP_VISIBLE, 48);
});

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
        } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
            out.push(full);
        }
    }
    return out;
}

test('every dialog template has something to hold', () => {
    const handle = /mat-dialog-title|matDialogTitle|mat-dialog-draggable|class="[^"]*\b(dialog-header|dialog-modal-close|dialog-drag-handle)\b/;
    const dialogs = [];
    const missing = [];
    for (const file of walk(appDir)) {
        const source = fs.readFileSync(file, 'utf8');
        // a dialog component injects its MatDialogRef or MAT_DIALOG_DATA (constructor or inject())
        const components = source.split('@Component(').slice(1);
        for (const component of components) {
            const body = component.split(/\n@Component\(|\nexport class [\s\S]*?\n}\n/)[0];
            const ctor = component.match(/constructor\s*\(([\s\S]*?)\)\s*\{/);
            const injected = /inject\(\s*(MatDialogRef|MAT_DIALOG_DATA)\b/.test(body);
            if (!injected && (!ctor || !/MatDialogRef\s*<|MAT_DIALOG_DATA/.test(ctor[1]))) {
                continue;
            }
            const url = component.match(/templateUrl:\s*['"]([^'"]+)['"]/);
            const inline = component.match(/template:\s*`([\s\S]*?)`/);
            const template = url ? fs.readFileSync(path.join(path.dirname(file), url[1]), 'utf8') : inline ? inline[1] : '';
            const name = path.relative(appDir, file) + (url ? ' → ' + url[1] : '');
            dialogs.push(name);
            if (!handle.test(template)) {
                missing.push(name);
            }
        }
    }
    assert.ok(dialogs.length > 80, `found ${dialogs.length} dialogs`);
    assert.deepEqual(missing, []);
});

test('the service starts with the app, the old directive is gone, handles get the move cursor and touch-action', () => {
    const app = fs.readFileSync(path.join(appDir, 'app.component.ts'), 'utf8');
    assert.match(app, /dialogDrag\.start\(\)/);
    const module = fs.readFileSync(path.join(appDir, 'app.module.ts'), 'utf8');
    assert.doesNotMatch(module, /DialogDraggableDirective/);
    assert.equal(fs.existsSync(path.join(appDir, '_directives/dialog-draggable.directive.ts')), false);
    const css = fs.readFileSync(path.join(__dirname, '../src/styles.css'), 'utf8');
    for (const selector of drag.DRAG_HANDLES.split(',').map(s => s.trim())) {
        assert.ok(css.includes('.mat-mdc-dialog-container ' + selector), selector);
    }
    assert.match(css, /touch-action: none/);
    const service = fs.readFileSync(path.join(appDir, '_services/dialog-drag.service.ts'), 'utf8');
    assert.match(service, /addEventListener\('pointerdown', this\.onDown, true\)/);
    assert.match(service, /runOutsideAngular/);
});
