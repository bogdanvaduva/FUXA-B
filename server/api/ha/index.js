/**
 * 'api/ha': high availability (docs/specs/004-high-availability)
 *  GET /api/ha/health   no authentication, for load balancers: 200 { role: 'active' } | 503 { role: 'standby' }
 *  GET /api/ha/status   admin: { enabled, node, role, projectId, owner, expiresAt }
 */

'use strict';

const express = require('express');
const authJwt = require('../jwt-helper');

var runtime;
var secureFnc;
var checkGroupsFnc;

function role() {
    return runtime.ha ? runtime.ha.role() : 'active';
}

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function () {
        const haApp = express();

        haApp.get('/api/ha/health', function (req, res) {
            const value = role();
            res.status(value === 'active' ? 200 : 503).json({ role: value });
        });

        haApp.get('/api/ha/status', secureFnc, function (req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error('api get ha status: Token Expired');
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
                runtime.logger.error('api get ha status: Unauthorized!');
            } else {
                res.json(runtime.ha ? runtime.ha.status() : { enabled: false, role: 'active' });
            }
        });

        return haApp;
    }
};
