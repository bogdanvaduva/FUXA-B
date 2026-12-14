/**
 * TASK-001 of docs/specs/003-editing-together: revisions of the project items
 */
'use strict';

const assert = require('assert');
const Module = require('module');
const revisions = require('../../runtime/project/revisions');

describe('Project revisions (003 TASK-001)', function () {

    describe('sectionOf matches project.setProjectData', function () {
        let project;
        let written;
        let originalLoad;
        const projectPath = require.resolve('../../runtime/project');

        before(function () {
            delete require.cache[projectPath];
            originalLoad = Module._load;
            written = [];
            const realStorage = require('../../runtime/project/prjstorage');
            const recorder = Object.assign({}, realStorage, {
                setSection: async (section, pid) => { written.push({ table: section.table, name: section.name, remove: false, pid }); },
                deleteSection: async (section, pid) => { written.push({ table: section.table, name: section.name, remove: true, pid }); }
            });
            Module._load = function (request, parent) {
                if (request === './prjstorage' && parent && parent.filename === projectPath) {
                    return recorder;
                }
                return originalLoad.apply(this, arguments);
            };
            project = require('../../runtime/project');
        });

        after(function () {
            Module._load = originalLoad;
            delete require.cache[projectPath];
        });

        it('gives the table and row name of every command', async function () {
            const commands = Object.keys(revisions.COMMANDS);
            assert.deepStrictEqual(commands.slice().sort(), Array.from(new Set(Object.values(project.ProjectDataCmdType))).sort());
            for (const cmd of commands) {
                const value = { id: 'i-' + cmd, name: 'n-' + cmd };
                written = [];
                await project.setProjectData(cmd, value, 99);     // another project: storage only
                assert.strictEqual(written.length, 1, cmd);
                const expected = revisions.sectionOf(cmd, value);
                assert.deepStrictEqual({ table: written[0].table, name: written[0].name, remove: written[0].remove },
                    { table: expected.table, name: expected.name, remove: expected.remove }, cmd);
            }
        });
    });

    it('has no section for an unknown command or an item without its key', function () {
        assert.strictEqual(revisions.sectionOf('nope', { id: 'x' }), null);
        assert.strictEqual(revisions.sectionOf('set-view', {}), null);
        assert.strictEqual(revisions.sectionOf('set-view', null), null);
        assert.deepStrictEqual(revisions.sectionOf('layout', {}), { table: 'general', name: 'layout', remove: false });
        assert.strictEqual(revisions.keyOf(revisions.sectionOf('set-alarm', { name: 'hi' })), 'alarms:hi');
    });

    it('is the hash of the stored row, empty when there is none', async function () {
        const rows = { 'views:v1': [{ name: 'v1', value: '{"id":"v1"}' }], 'views:': [{ name: 'v1', value: '{"id":"v1"}' }, { name: 'v2', value: '{"a":1}' }] };
        const store = { getSection: async (table, name) => rows[`${table}:${name || ''}`] || [] };
        const rev = revisions.create(store);
        const r1 = await rev.revisionOf('views', 'v1');
        assert.strictEqual(r1, revisions.hash('{"id":"v1"}'));
        assert.strictEqual(r1.length, 16);
        assert.strictEqual(await rev.revisionOf('views', 'missing'), '');
        const all = await rev.allRevisions(3);
        assert.strictEqual(all['views:v1'], r1);
        assert.strictEqual(all['views:v2'], revisions.hash('{"a":1}'));
        assert.notStrictEqual(all['views:v1'], all['views:v2']);
    });

    it('skips the device credentials in the project revisions', async function () {
        const asked = [];
        const rev = revisions.create({ getSection: async (table) => { asked.push(table); return []; } });
        await rev.allRevisions();
        assert.ok(!asked.includes('devicesSecurity'));
        assert.ok(asked.includes('views'));
    });

    it('runs the calls with one key one after the other', async function () {
        const rev = revisions.create({ getSection: async () => [] });
        const order = [];
        const slow = rev.withLock('k', async () => { order.push('a-start'); await new Promise(r => setTimeout(r, 30)); order.push('a-end'); });
        const fast = rev.withLock('k', async () => { order.push('b'); });
        const other = rev.withLock('other', async () => { order.push('c'); });
        await Promise.all([slow, fast, other]);
        assert.deepStrictEqual(order.filter(x => x !== 'c'), ['a-start', 'a-end', 'b']);
        assert.ok(order.indexOf('c') < order.indexOf('a-end'));
        // a failing call doesn't block the next one
        await assert.rejects(rev.withLock('k', async () => { throw new Error('x'); }));
        assert.strictEqual(await rev.withLock('k', async () => 5), 5);
    });

    it('holds the item lock of the store for an item save (ADR-005)', async function () {
        const held = [];
        const rev = revisions.create({
            getSection: async () => [],
            withItemLock: async (pid, key, fn) => { held.push([pid, key]); return fn(); }
        });
        assert.strictEqual(await rev.withLock('3:views:v1', async () => 7, { pid: 3, key: 'views:v1' }), 7);
        assert.strictEqual(await rev.withLock('k', async () => 8), 8);
        assert.deepStrictEqual(held, [[3, 'views:v1']]);
        // a store without item lock (SQLite): the call runs as before
        const plain = revisions.create({ getSection: async () => [] });
        assert.strictEqual(await plain.withLock('k', async () => 9, { pid: 1, key: 'views:v1' }), 9);
    });
});
