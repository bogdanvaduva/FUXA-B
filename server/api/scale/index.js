/**
 * 'api/scale': health and scaled-mode status (docs/specs/021-horizontal-scaling, design §2.2)
 *  GET /api/scale/health   admin: metrics snapshot of this server process
 *  GET /api/scale/status   admin: { enabled, node, nodes, shards, projectLeases }
 */

'use strict';

const express = require('express');
const authJwt = require('../jwt-helper');

var runtime;
var secureFnc;
var checkGroupsFnc;

function _admin(req, res, route) {
    const permission = checkGroupsFnc(req);
    if (res.statusCode === 403) {
        runtime.logger.error(`api get ${route}: Token Expired`);
        return false;
    }
    if (!authJwt.haveAdminPermission(permission)) {
        res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
        runtime.logger.error(`api get ${route}: Unauthorized!`);
        return false;
    }
    return true;
}

function _health() {
    return runtime.metrics ? runtime.metrics.snapshot() : {};
}

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function () {
        const scaleApp = express();

        scaleApp.get('/api/scale/health', secureFnc, function (req, res) {
            if (_admin(req, res, 'scale health')) {
                res.json(_health());
            }
        });

        scaleApp.get('/api/scale/status', secureFnc, async function (req, res) {
            if (!_admin(req, res, 'scale status')) {
                return;
            }
            try {
                if (runtime.scale && runtime.scale.enabled && runtime.scale.clusterStatus) {
                    res.json(await runtime.scale.clusterStatus());
                } else {
                    const health = _health();
                    res.json({
                        enabled: false,
                        node: health.node,
                        nodes: [{ node: health.node, role: health.role, alive: true, health: health }],
                        shards: [],
                        projectLeases: []
                    });
                }
            } catch (err) {
                runtime.logger.error(`api get scale status: ${err && err.message || err}`);
                res.status(500).json({ error: 'unexpected_error', message: String(err && err.message || err) });
            }
        });

        return scaleApp;
    }
};
