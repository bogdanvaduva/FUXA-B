/**
 * Presence of the editors (docs/specs/003-editing-together): the view each editor socket is editing,
 * sent to the room of its project as 'editor-presence' { editors: [{ id, user, viewId }] }.
 * Kept on the sockets of this server only (ADR-003).
 */

'use strict';

const EDITOR_PRESENCE = 'editor-presence';
const MAX_VIEW_ID = 200;

function create(options) {
    const live = options.live;

    /**
     * The socket edits viewId (null: no view), tell the editors of its project
     */
    function set(socket, viewId) {
        const value = (typeof viewId === 'string' && viewId && viewId.length <= MAX_VIEW_ID) ? viewId : null;
        if ((socket.editingView || null) === value) {
            return false;
        }
        socket.editingView = value;
        _send(socket.projectId);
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
        return true;
    }

    function list(projectId) {
        const editors = [];
        live.forEachSocketInProject(projectId, (socket) => {
            if (socket.editingView && socket.connected !== false) {
                editors.push({ id: socket.id, user: socket.userId || 'guest', viewId: socket.editingView });
            }
        });
        return editors;
    }

    function _send(projectId) {
        if (projectId === null || projectId === undefined) {
            return;
        }
        live.emitToProject(projectId, EDITOR_PRESENCE, { editors: list(projectId) });
    }

    return { set, leave, list };
}

module.exports = {
    create: create,
    EDITOR_PRESENCE: EDITOR_PRESENCE
};
