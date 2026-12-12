/**
 * 'api/gateways': gateways connected to this server (settings.role 'gateway'), admin only
 *  GET /api/gateways   [{ id, remote, version, connectedAt, ready, devices: [{ project, device, status }] }]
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
        const gatewaysApp = express();

        gatewaysApp.get('/api/gateways', secureFnc, function (req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error('api get gateways: Token Expired');
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
                runtime.logger.error('api get gateways: Unauthorized!');
            } else {
                res.json(runtime.gatewayHub ? runtime.gatewayHub.list() : []);
            }
        });

        return gatewaysApp;
    }
};
