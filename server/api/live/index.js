/**
 * 'api/live': socket.io clients of the live channel per project room, admin only
 *  GET /api/live/connections   { running: { id, name } | null, projects: [{ id, name, connections }], unattached, total }
 * See docs/specs/001-project-live-updates/data-model.md §4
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

        return liveApp;
    }
};
