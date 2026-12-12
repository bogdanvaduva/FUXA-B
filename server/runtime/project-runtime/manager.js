/**
 * Project runtimes manager: runs the projects of settings.runtimeProjects in addition to the open one.
 * See docs/specs/002-project-runtimes (design §1.4).
 */

'use strict';

const { State } = require('./index');

/**
 * @param {*} options { logger, settings: () => settings, getProjectId: async (name) => id|null,
 *                      openProject: async () => { id, name }|null, factory: ({ id, name }) => ProjectRuntime }
 */
function ProjectRuntimes(options) {
    const logger = options.logger;
    var runtimes = new Map();               // project id -> ProjectRuntime
    var unknown = [];                       // names of settings.runtimeProjects not in the store
    var warned = new Set();
    var queue = Promise.resolve();

    /**
     * Start the runtimes of the listed projects and stop the ones no longer listed. Never rejects.
     */
    this.reconcile = function () {
        return _enqueue(async () => {
            const names = _listedNames();
            let open = null;
            try {
                open = await options.openProject();
            } catch (err) {
                _log('warn', `project runtimes: open project not available: ${_message(err)}`);
            }
            const wanted = new Map();
            const missing = [];
            for (const name of names) {
                if (open && open.name === name) {
                    continue;                // the open project runs in the main runtime
                }
                let id = null;
                try {
                    id = await options.getProjectId(name);
                } catch (err) {
                    _log('error', `project runtimes: '${name}' not resolved: ${_message(err)}`);
                }
                if (id === null || id === undefined) {
                    missing.push(name);
                    if (!warned.has(name)) {
                        warned.add(name);
                        _log('warn', `project runtimes: project '${name}' of runtimeProjects is not in the store`);
                    }
                    continue;
                }
                if (open && open.id !== null && open.id !== undefined && Number(open.id) === Number(id)) {
                    continue;
                }
                wanted.set(Number(id), name);
            }
            unknown = missing;
            // stop the ones no longer wanted (or renamed)
            for (const [id, prt] of Array.from(runtimes.entries())) {
                if (wanted.get(id) !== prt.name) {
                    runtimes.delete(id);
                    await prt.stop();
                }
            }
            // start the new ones
            for (const [id, name] of wanted.entries()) {
                if (runtimes.has(id)) {
                    continue;
                }
                const prt = options.factory({ id: id, name: name });
                runtimes.set(id, prt);
                await prt.start();
            }
        });
    };

    this.stopAll = function () {
        return _enqueue(async () => {
            const all = Array.from(runtimes.values());
            runtimes = new Map();
            await Promise.all(all.map(prt => prt.stop()));
        });
    };

    this.get = function (id) {
        if (id === null || id === undefined) {
            return null;
        }
        return runtimes.get(Number(id)) || null;
    };

    this.has = function (id) {
        return !!this.get(id);
    };

    this.findByName = function (name) {
        return Array.from(runtimes.values()).find(prt => prt.name === name) || null;
    };

    this.reloadProject = function (id) {
        const prt = this.get(id);
        return prt ? prt.reload() : Promise.resolve();
    };

    this.reloadAll = function () {
        return Promise.all(Array.from(runtimes.values()).map(prt => prt.reload()));
    };

    /**
     * data-model §2, the unknown names last
     */
    this.list = function () {
        const result = Array.from(runtimes.values()).map(prt => prt.info());
        unknown.forEach(name => result.push({ id: null, name: name, state: State.unknown, devices: 0, error: 'project not found' }));
        return result;
    };

    function _listedNames() {
        const settings = options.settings() || {};
        const list = Array.isArray(settings.runtimeProjects) ? settings.runtimeProjects : [];
        return Array.from(new Set(list.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim())));
    }

    function _enqueue(fn) {
        queue = queue.catch(() => {}).then(fn).catch(err => _log('error', `project runtimes: ${_message(err)}`));
        return queue;
    }

    function _log(level, message) {
        if (logger && typeof logger[level] === 'function') {
            logger[level](message);
        }
    }
}

function _message(err) {
    return (err && err.message) ? err.message : String(err);
}

module.exports = {
    create: function (options) {
        return new ProjectRuntimes(options);
    }
};
