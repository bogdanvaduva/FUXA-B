/**
 * Presence of the editors (docs/specs/003-editing-together): the view each editor socket is editing,
 * sent to the room of its project as 'editor-presence' { editors: [{ id, user, viewId }] }.
 * The editors of this server are kept on its sockets; with a PostgreSQL store the servers exchange
 * them over NOTIFY (publish / onRemote, ADR-004), so the list covers every server of the store.
 */

'use strict';

const EDITOR_PRESENCE = 'editor-presence';
const MAX_VIEW_ID = 200;
const MAX_TEXT = 100;
const MAX_EDITORS = 50;             // per message: a NOTIFY payload must stay below 8000 bytes
const HEARTBEAT_MS = 10000;
const TTL_MS = 30000;

const MessageType = {
    editors: 'editors',             // { project, editors } the editors of the sending server on a project
    request: 'request',             // send your editors now
    bye: 'bye',                     // the sending server stops
    ready: 'ready'                  // local only: the store listener is (re)connected
};

function _text(value, max) {
    return (typeof value === 'string' && value && value.length <= max) ? value : null;
}

/**
 * @param {*} options { live, logger, publish?, heartbeatMs?, ttlMs?, now? }
 *  publish(message): send a message to the other servers of the store (none: presence of this server only)
 */
function create(options) {
    const live = options.live;
    const logger = options.logger;
    const publish = typeof options.publish === 'function' ? options.publish : null;
    const heartbeatMs = options.heartbeatMs || HEARTBEAT_MS;
    const ttlMs = options.ttlMs || TTL_MS;
    const now = options.now || Date.now;
    const remote = new Map();       // origin -> Map(project key -> { project, editors, expires })
    const published = new Set();    // project keys last published with editors
    let timer = null;

    /**
     * The socket edits viewId (null: no view), tell the editors of its project
     */
    function set(socket, viewId) {
        const value = _text(viewId, MAX_VIEW_ID);
        if ((socket.editingView || null) === value) {
            return false;
        }
        socket.editingView = value;
        _send(socket.projectId);
        _publishProject(socket.projectId);
        return true;
    }

    /**
     * The socket left (disconnect): tell the editors of its project if it was editing
     */
    function leave(socket, projectId) {
        if (!socket.editingView) {
            return false;
        }
        socket.editingView = null;
        _send(projectId);
        _publishProject(projectId);
        return true;
    }

    /**
     * The editors of the project: of this server, then of the other servers
     */
    function list(projectId) {
        const editors = _localList(projectId);
        const key = _key(projectId);
        const time = now();
        remote.forEach(projects => {
            const entry = projects.get(key);
            if (entry && entry.expires > time) {
                editors.push(...entry.editors);
            }
        });
        return editors;
    }

    /**
     * A message of another server of the store (origin: its id), or 'ready' from the store listener
     */
    function onRemote(message, origin) {
        if (!message || typeof message !== 'object') {
            return;
        }
        if (message.type === MessageType.ready) {
            _publishAll();
            _call({ type: MessageType.request });
            return;
        }
        if (!_text(origin, MAX_TEXT)) {
            return;
        }
        if (message.type === MessageType.request) {
            _publishAll();
        } else if (message.type === MessageType.bye) {
            const projects = remote.get(origin);
            remote.delete(origin);
            projects && projects.forEach(entry => _send(entry.project));
        } else if (message.type === MessageType.editors && message.project !== null && message.project !== undefined) {
            const key = _key(message.project);
            const editors = (Array.isArray(message.editors) ? message.editors : []).slice(0, MAX_EDITORS).map(editor => ({
                id: _text(editor && editor.id, MAX_TEXT),
                user: _text(editor && editor.user, MAX_TEXT) || 'guest',
                viewId: _text(editor && editor.viewId, MAX_VIEW_ID)
            })).filter(editor => editor.id && editor.viewId);
            let projects = remote.get(origin);
            const before = projects && projects.get(key);
            if (!editors.length) {
                if (!before) {
                    return;
                }
                projects.delete(key);
                if (!projects.size) {
                    remote.delete(origin);
                }
            } else {
                if (!projects) {
                    projects = new Map();
                    remote.set(origin, projects);
                }
                projects.set(key, { project: message.project, editors: editors, expires: now() + ttlMs });
                if (before && JSON.stringify(before.editors) === JSON.stringify(editors)) {
                    return;     // heartbeat: same editors
                }
            }
            _send(message.project);
        }
        _schedule();
    }

    /**
     * Every heartbeat: publish the projects with editors again, drop the expired remote editors
     */
    function tick() {
        _publishAll();
        const time = now();
        remote.forEach((projects, origin) => {
            projects.forEach((entry, key) => {
                if (entry.expires <= time) {
                    projects.delete(key);
                    _send(entry.project);
                }
            });
            if (!projects.size) {
                remote.delete(origin);
            }
        });
        _schedule();
    }

    /**
     * The server stops: tell the other servers, forget theirs
     */
    function stop() {
        clearInterval(timer);
        timer = null;
        const bye = published.size ? _call({ type: MessageType.bye }) : Promise.resolve();
        published.clear();
        remote.clear();
        return bye;
    }

    function _key(projectId) {
        return String(projectId);
    }

    function _localList(projectId) {
        const editors = [];
        live.forEachSocketInProject(projectId, (socket) => {
            if (socket.editingView && socket.connected !== false) {
                editors.push({ id: socket.id, user: socket.userId || 'guest', viewId: socket.editingView });
            }
        });
        return editors;
    }

    /**
     * The projects this server may have editors on: the ones it published, and the running project
     */
    function _localProjects() {
        const projects = new Map();
        published.forEach(key => projects.set(key, isNaN(Number(key)) ? key : Number(key)));
        const running = live.runningProject && live.runningProject();
        if (running && running.id !== null && running.id !== undefined) {
            projects.set(_key(running.id), running.id);
        }
        return projects;
    }

    function _publishProject(projectId) {
        if (!publish || projectId === null || projectId === undefined) {
            return;
        }
        const key = _key(projectId);
        const editors = _localList(projectId).slice(0, MAX_EDITORS);
        if (!editors.length && !published.has(key)) {
            return;
        }
        if (editors.length) {
            published.add(key);
        } else {
            published.delete(key);
        }
        _call({ type: MessageType.editors, project: projectId, editors: editors });
        _schedule();
    }

    /**
     * Publish the editors of every project this server has (or had) editors on
     */
    function _publishAll() {
        _localProjects().forEach(projectId => _publishProject(projectId));
    }

    function _call(message) {
        return Promise.resolve().then(() => publish && publish(message)).catch(err => {
            logger && logger.warn(`presence: publish failed: ${err && err.message ? err.message : err}`);
        });
    }

    /**
     * Run the heartbeat while there is something to publish or to expire
     */
    function _schedule() {
        const needed = !!publish && (published.size > 0 || remote.size > 0);
        if (needed && !timer) {
            timer = setInterval(tick, heartbeatMs);
            timer.unref && timer.unref();
        } else if (!needed && timer) {
            clearInterval(timer);
            timer = null;
        }
    }

    function _send(projectId) {
        if (projectId === null || projectId === undefined) {
            return;
        }
        live.emitToProject(projectId, EDITOR_PRESENCE, { editors: list(projectId) });
    }

    return { set, leave, list, onRemote, tick, stop };
}

module.exports = {
    create: create,
    EDITOR_PRESENCE: EDITOR_PRESENCE,
    MessageType: MessageType
};
