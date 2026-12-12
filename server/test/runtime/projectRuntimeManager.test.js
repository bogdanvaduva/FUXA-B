/**
 * TASK-003 of docs/specs/002-project-runtimes: project runtimes manager
 */
'use strict';

const assert = require('assert');
const manager = require('../../runtime/project-runtime/manager');

function setup(initial) {
    const settings = { runtimeProjects: initial };
    const store = { A: 1, B: 2, C: 3 };
    const created = [];
    const warnings = [];
    const runtimes = manager.create({
        logger: { info() {}, warn(msg) { warnings.push(msg); }, error() {} },
        settings: () => settings,
        getProjectId: async (name) => (name in store ? store[name] : null),
        openProject: async () => ({ id: 1, name: 'A' }),
        factory: (project) => {
            const prt = {
                id: project.id, name: project.name, state: 'stopped', reloads: 0,
                async start() { this.state = 'running'; },
                async stop() { this.state = 'stopped'; },
                async reload() { this.reloads++; },
                info() { return { id: this.id, name: this.name, state: this.state, devices: 0, error: null }; }
            };
            created.push(prt);
            return prt;
        }
    });
    return { settings, runtimes, created, warnings };
}

describe('Project runtimes manager (002 TASK-003)', function () {

    it('runs each listed project once, skips the open one and lists the unknown ones', async function () {
        const { runtimes, created, warnings } = setup(['B', 'A', 'B', ' X ', '', 7]);
        await runtimes.reconcile();
        assert.deepStrictEqual(created.map(prt => prt.name), ['B']);
        assert.deepStrictEqual(runtimes.list(), [
            { id: 2, name: 'B', state: 'running', devices: 0, error: null },
            { id: null, name: 'X', state: 'unknown', devices: 0, error: 'project not found' }
        ]);
        assert.strictEqual(warnings.length, 1);
        assert.strictEqual(runtimes.get(2).name, 'B');
        assert.strictEqual(runtimes.get('2').name, 'B');
        assert.strictEqual(runtimes.has(1), false);
        assert.strictEqual(runtimes.findByName('B').id, 2);
        // the warning is given once
        await runtimes.reconcile();
        assert.strictEqual(warnings.length, 1);
        assert.strictEqual(created.length, 1);
    });

    it('stops the runtimes no longer listed and keeps the others', async function () {
        const { settings, runtimes, created } = setup(['B', 'C']);
        await runtimes.reconcile();
        const [b, c] = created;
        settings.runtimeProjects = ['C'];
        await runtimes.reconcile();
        assert.strictEqual(b.state, 'stopped');
        assert.strictEqual(c.state, 'running');
        assert.strictEqual(runtimes.has(2), false);
        assert.strictEqual(created.length, 2);
    });

    it('stops every runtime', async function () {
        const { runtimes, created } = setup(['B', 'C']);
        await runtimes.reconcile();
        await runtimes.stopAll();
        assert.deepStrictEqual(created.map(prt => prt.state), ['stopped', 'stopped']);
        assert.deepStrictEqual(runtimes.list(), []);
    });

    it('reloads one project or all of them', async function () {
        const { runtimes, created } = setup(['B', 'C']);
        await runtimes.reconcile();
        await runtimes.reloadProject(3);
        await runtimes.reloadProject(99);
        assert.deepStrictEqual(created.map(prt => prt.reloads), [0, 1]);
        await runtimes.reloadAll();
        assert.deepStrictEqual(created.map(prt => prt.reloads), [1, 2]);
    });

    it('runs nothing without the setting', async function () {
        const { runtimes, created } = setup(undefined);
        await runtimes.reconcile();
        assert.strictEqual(created.length, 0);
    });
});
