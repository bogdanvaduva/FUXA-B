/**
 * Live channel: the only place that sends live data (values, status, alarms, ...) to the socket.io clients.
 * Every socket is attached to one project room ('project:<id>') when its user may access that project
 * (same rule as the REST API, api/project-permission), and the project data is sent to that room only.
 * See docs/specs/001-project-live-updates.
 *
 * Server -> client 'project-access' { id, name, granted, reason? } after every attach.
 * A socket may name a project in its handshake query (`project`): it is then attached to that project
 * if a runtime runs it (docs/specs/002-project-runtimes), else it gets the reason 'not-running'.
 */

'use strict';

const { canAccessProject } = require('../../api/project-permission');

const ROOM_PREFIX = 'project:';
const ROOM_NONE = ROOM_PREFIX + 'none';      // security off and the running project unknown
const PROJECT_ACCESS = 'project-access';
const SIGN_OUT_DISCONNECT_DELAY = 1000;   // ms: the client receives the sign out event before the disconnection

function roomOf(id) {
    return (id === null || id === undefined) ? null : ROOM_PREFIX + id;
}

function LiveChannel() {
    var io = null;
    var logger = null;
    var isSecure = () => true;
    var socketPermission = () => undefined;
    var isAdmin = () => false;
    var projectSource = () => Promise.reject(new Error('no project source'));
    var projectPermission = () => Promise.resolve(null);
    var requestedProject = () => null;      // (socket) => project name the socket asked for, or null
    var resolveProject = async () => null;  // async (name) => { id, name } of a running project, or null
    var projectName = () => null;           // (id) => name of a running project, for countByProject
    var onLeave = () => {};                 // (socket, projectId) before a socket leaves its project room
    var running = null;                     // { id, name } cache of projectSource

    /**
     * @param {*} options { io, logger, isSecure, socketPermission, isAdmin, projectSource, projectPermission,
     *                      requestedProject, resolveProject, projectName, onLeave }
     */
    this.init = function (options) {
        io = options.io;
        logger = options.logger;
        isSecure = options.isSecure || isSecure;
        socketPermission = options.socketPermission || socketPermission;
        isAdmin = options.isAdmin || isAdmin;
        projectSource = options.projectSource || projectSource;
        projectPermission = options.projectPermission || projectPermission;
        requestedProject = options.requestedProject || (() => null);
        resolveProject = options.resolveProject || (async () => null);
        projectName = options.projectName || (() => null);
        onLeave = options.onLeave || (() => {});
        running = null;
    };

    this.runningProject = function () {
        return running ? Object.assign({}, running) : null;
    };

    /**
     * Attach the socket to the running project (or to nothing when its user may not access it), tell the
     * client the result. Never rejects. Attaches of the same socket run one after the other.
     * @returns {Promise<{ id, name, granted, reason? }>}
     */
    this.attach = function (socket) {
        const previous = socket.liveReady || Promise.resolve();
        socket.liveReady = previous.catch(() => {}).then(() => _attach(socket));
        return socket.liveReady;
    };

    /**
     * Wait for the pending attach of the socket.
     * @returns {Promise<boolean>} true if the socket is attached to a project
     */
    this.whenAttached = async function (socket) {
        if (!socket || !socket.liveReady) {
            return false;
        }
        await socket.liveReady.catch(() => {});
        return !!socket.projectRoom;
    };

    /**
     * Read the running project again and attach every connected socket to it (project switch).
     * Never rejects.
     */
    this.reattachAll = async function () {
        running = null;
        try {
            await _loadRunning();
        } catch (err) {
            _log('error', `live: running project not available: ${err && err.message || err}`);
        }
        const sockets = io ? Array.from(io.sockets.sockets.values()) : [];
        const results = await Promise.all(sockets.map(socket => this.attach(socket)));
        const granted = results.filter(result => result && result.granted).length;
        const project = running ? `'${running.name}' (${running.id})` : 'unknown';
        _log('info', `live: project ${project} attached ${granted}, denied ${results.length - granted}`);
    };

    this.emitToProject = function (id, event, data) {
        _emitToRoom(roomOf(id), event, data);
    };

    this.emitToRunning = function (event, data) {
        _emitToRoom(_runningRoom(), event, data);
    };

    this.forEachSocketInProject = function (id, fn) {
        _forEachSocketInRoom(roomOf(id), fn);
    };

    this.forEachSocketInRunning = function (fn) {
        _forEachSocketInRoom(_runningRoom(), fn);
    };

    /**
     * Room of the running project (null when none and secure): the value dispatcher compares it
     * with socket.projectRoom (docs/specs/021-horizontal-scaling)
     */
    this.runningRoom = function () {
        return _runningRoom();
    };

    /**
     * To every connected socket, attached or not: only for data that is not of a project (heartbeat)
     */
    this.emitToAll = function (event, data) {
        if (io) {
            io.emit(event, data);
        }
    };

    /**
     * Tell every connected socket the event, then disconnect the signed in ones (not the guests):
     * their user is no longer valid (users store changed), the client signs in again. Return the disconnected count
     */
    this.signOutAuthenticated = function (event) {
        if (!io) {
            return 0;
        }
        io.emit(event, {});
        let count = 0;
        Array.from(io.sockets.sockets.values()).forEach(socket => {
            if (socket.isAuthenticated && socket.userId && socket.userId !== 'guest') {
                count++;
                // no rights from now on, disconnected once the event is sent
                socket.isAuthenticated = false;
                socket.userId = null;
                socket.userGroups = null;
                setTimeout(() => socket.disconnect(true), SIGN_OUT_DISCONNECT_DELAY);
            }
        });
        return count;
    };

    /**
     * Connections per project room, see docs/specs/001-project-live-updates/data-model.md §4
     */
    this.countByProject = function () {
        const result = { running: this.runningProject(), projects: [], unattached: 0, total: 0 };
        if (!io) {
            return result;
        }
        const sockets = Array.from(io.sockets.sockets.values());
        result.total = sockets.length;
        result.unattached = sockets.filter(socket => !socket.projectRoom).length;
        const rooms = io.sockets.adapter && io.sockets.adapter.rooms ? io.sockets.adapter.rooms : new Map();
        rooms.forEach((members, room) => {
            if (typeof room !== 'string' || !room.startsWith(ROOM_PREFIX) || !members || !members.size) {
                return;
            }
            const id = room === ROOM_NONE ? null : Number(room.substring(ROOM_PREFIX.length));
            const name = (running && id !== null && Number(running.id) === id) ? running.name : (id !== null ? projectName(id) || null : null);
            result.projects.push({ id: id, name: name, connections: members.size });
        });
        return result;
    };

    this.close = function () {
        running = null;
        io = null;
    };

    async function _loadRunning() {
        if (running) {
            return running;
        }
        const project = await projectSource();
        if (!project || project.id === null || project.id === undefined) {
            throw new Error('the running project has no id');
        }
        running = { id: project.id, name: project.name || '' };
        return running;
    }

    async function _attach(socket) {
        let access;
        try {
            await _leave(socket);
            let project = null;
            const requested = _requested(socket);
            try {
                await _loadRunning();
            } catch (err) {
                _log('error', `live: running project not available: ${err && err.message || err}`);
            }
            if (requested && !(running && running.name === requested)) {
                project = await resolveProject(requested);
                if (!project) {
                    access = { id: null, name: requested, granted: false, reason: 'not-running' };
                }
            } else {
                project = running;
            }
            if (access) {
                // the requested project doesn't run
            } else if (!project) {
                if (!isSecure()) {
                    await _join(socket, ROOM_NONE, null);
                    access = { id: null, name: '', granted: true };
                } else {
                    access = { id: null, name: '', granted: false, reason: 'unavailable' };
                }
            } else {
                access = { id: project.id, name: project.name, granted: false };
                let granted = !isSecure() || !!isAdmin(socket);
                if (!granted) {
                    try {
                        const permission = await projectPermission(project.name);
                        granted = canAccessProject(socketPermission(socket), permission, false);
                    } catch (err) {
                        _log('error', `live: permission of project '${project.name}' not available: ${err && err.message || err}`);
                        access.reason = 'unavailable';
                    }
                }
                if (granted) {
                    await _join(socket, roomOf(project.id), project.id);
                    access.granted = true;
                } else if (!access.reason) {
                    access.reason = 'forbidden';
                }
            }
        } catch (err) {
            _log('error', `live: attach failed: ${err && err.message || err}`);
            access = { id: null, name: '', granted: false, reason: 'unavailable' };
        }
        try {
            socket.emit(PROJECT_ACCESS, access);
        } catch (err) {
            _log('error', `live: ${PROJECT_ACCESS} not sent: ${err && err.message || err}`);
        }
        return access;
    }

    async function _leave(socket) {
        const room = socket.projectRoom;
        if (room) {
            try {
                onLeave(socket, socket.projectId);
            } catch (err) {
                _log('error', `live: leave of ${socket.id} failed: ${err && err.message || err}`);
            }
        }
        socket.projectRoom = null;
        socket.projectId = null;
        if (room) {
            await socket.leave(room);
        }
    }

    async function _join(socket, room, id) {
        await socket.join(room);
        socket.projectRoom = room;
        socket.projectId = id;
    }

    function _requested(socket) {
        try {
            const name = requestedProject(socket);
            return (typeof name === 'string' && name.trim()) ? name.trim() : null;
        } catch (err) {
            return null;
        }
    }

    function _runningRoom() {
        if (running) {
            return roomOf(running.id);
        }
        return isSecure() ? null : ROOM_NONE;
    }

    function _emitToRoom(room, event, data) {
        if (io && room) {
            io.to(room).emit(event, data);
        }
    }

    function _forEachSocketInRoom(room, fn) {
        if (!io || !room) {
            return;
        }
        const rooms = io.sockets.adapter && io.sockets.adapter.rooms;
        const members = rooms ? rooms.get(room) : null;
        if (!members) {
            return;
        }
        Array.from(members).forEach(socketId => {
            const socket = io.sockets.sockets.get(socketId);
            if (!socket) {
                return;
            }
            try {
                fn(socket);
            } catch (err) {
                _log('error', `live: send to ${socketId} failed: ${err && err.message || err}`);
            }
        });
    }

    function _log(level, message) {
        if (logger && typeof logger[level] === 'function') {
            logger[level](message);
        }
    }
}

module.exports = {
    create: function () {
        return new LiveChannel();
    },
    PROJECT_ACCESS: PROJECT_ACCESS,
    ROOM_PREFIX: ROOM_PREFIX,
    ROOM_NONE: ROOM_NONE,
    roomOf: roomOf
};
