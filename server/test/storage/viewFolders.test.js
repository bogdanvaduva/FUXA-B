'use strict';

/**
 * Hierarchical view folders (Phase 2 item 6). Loads the real TypeScript helper with a
 * lightweight transpile so the same logic the editor uses is exercised in Node.
 */

const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const Module = require('module');

function loadTs(relativePath, depModules) {
    const file = path.resolve(__dirname, relativePath);
    const source = fs.readFileSync(file, 'utf8');
    const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 }
    }).outputText;
    const mod = new Module(file, module);
    mod.filename = file;
    mod.paths = Module._nodeModulePaths(path.dirname(file));
    mod.require = (id) => {
        if (depModules && depModules[id]) {
            return depModules[id];
        }
        return require(id);
    };
    mod._compile(js, file);
    return mod.exports;
}

describe('View folders', function () {
    let expect, folders, ViewType;

    before(function () {
        expect = require('chai').expect;
        // minimal ViewType stub matching the client enum
        ViewType = { svg: 'svg', cards: 'cards', maps: 'maps', folder: 'folder' };
        folders = loadTs('../../../client/src/app/_helpers/view-folders.ts', {
            '../_models/hmi': { ViewType: ViewType }
        });
    });

    const view = (id, type, parentId) => ({ id: id, name: id, type: type || ViewType.svg, parentId: parentId || '' });

    it('identifies folders', function () {
        expect(folders.isFolder(view('f', ViewType.folder))).to.equal(true);
        expect(folders.isFolder(view('v', ViewType.svg))).to.equal(false);
        expect(folders.isFolder(null)).to.equal(false);
    });

    it('finds direct children of a folder', function () {
        const views = [view('f1', ViewType.folder), view('f2', ViewType.folder), view('v1', ViewType.svg, 'f1'), view('v2', ViewType.svg, 'f1')];
        expect(folders.childrenOf(views, 'f1').map(v => v.id)).to.deep.equal(['v1', 'v2']);
        expect(folders.childrenOf(views, '').map(v => v.id)).to.deep.equal(['f1', 'f2']);
    });

    it('flattens the tree with folder children indented', function () {
        const views = [
            view('f1', ViewType.folder), view('f2', ViewType.folder),
            view('v1', ViewType.svg, 'f1'), view('sf', ViewType.folder, 'f1'),
            view('v2', ViewType.svg, 'sf'), view('v3', ViewType.svg, 'f2'),
            view('orphan', ViewType.svg, 'missing')
        ];
        const tree = folders.flattenTree(views);
        expect(tree.map(n => [n.view.id, n.depth])).to.deep.equal([
            ['f1', 0], ['v1', 1], ['sf', 1], ['v2', 2], ['f2', 0], ['v3', 1], ['orphan', 0]
        ]);
    });

    it('detects ancestors and guards against cycles', function () {
        const views = [view('f1', ViewType.folder), view('f2', ViewType.folder, 'f1'), view('v', ViewType.svg, 'f2')];
        expect(folders.hasAncestor(views, 'v', 'f1')).to.equal(true);
        expect(folders.hasAncestor(views, 'v', 'f2')).to.equal(true);
        expect(folders.hasAncestor(views, 'f1', 'v')).to.equal(false);
        const cyclic = [view('a', ViewType.folder, 'b'), view('b', ViewType.folder, 'a')];
        expect(folders.hasAncestor(cyclic, 'a', 'b')).to.equal(true);
    });

    it('returns a folder and all its descendants', function () {
        const views = [
            view('f1', ViewType.folder), view('v1', ViewType.svg, 'f1'),
            view('f2', ViewType.folder, 'f1'), view('v2', ViewType.svg, 'f2')
        ];
        expect(folders.descendantIds(views, 'f1').sort()).to.deep.equal(['f2', 'v1', 'v2']);
        expect(folders.descendantIds(views, 'f2')).to.deep.equal(['v2']);
    });
});
