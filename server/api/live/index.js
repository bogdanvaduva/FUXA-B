/**
 * 'api/live': socket.io clients of the live channel per project room, admin only
 *  GET /api/live/connections   { running: { id, name } | null, projects: [{ id, name, connections }], unattached, total }
 * See docs/specs/001-project-live-updates/data-model.md §4
 *  GET /api/runtimes           { open: { id, name } | null, projects: [{ id, name, state, devices, error }] }
 * See docs/specs/002-project-runtimes/data-model.md §3
 */

'use strict';

const express = require('express');
const authJwt = require('../jwt-helper');

var runtime;
var secureFnc;
var checkGroupsFnc;

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function () {
        const liveApp = express();

        liveApp.get('/api/live/connections', secureFnc, function (req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error('api get live connections: Token Expired');
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
                runtime.logger.error('api get live connections: Unauthorized!');
            } else {
                res.json(runtime.live ? runtime.live.countByProject() : { running: null, projects: [], unattached: 0, total: 0 });
            }
        });

        liveApp.get('/api/runtimes', secureFnc, function (req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error('api get runtimes: Token Expired');
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
                runtime.logger.error('api get runtimes: Unauthorized!');
            } else {
                res.json({
                    open: runtime.live ? runtime.live.runningProject() : null,
                    projects: runtime.projectRuntimes ? runtime.projectRuntimes.list() : []
                });
            }
        });

        return liveApp;
    }
};
