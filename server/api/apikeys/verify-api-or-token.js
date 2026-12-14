'use strict';

const authJwt = require('../jwt-helper');
const findValidApiKey = require('./find-valid-key');

/**
 * Middleware that accepts either JWT (x-access-token) or API key (x-api-key).
 * It is active only when security is enabled.
 */
module.exports = function verifyApiOrToken(runtime) {
    return async function (req, res, next) {
        if (!runtime?.settings?.secureEnabled) {
            return next();
        }

        const apiKey = req.headers['x-api-key'];
        if (apiKey) {
            try {
                const validKey = await findValidApiKey(runtime, apiKey);

                if (validKey && validKey.gateway) {
                    // a key bound to a gateway is that gateway's connection credential: stored on an
                    // edge device, it must not open the admin REST API of the main server
                    return res.status(403).json({ error: 'forbidden_error', message: 'API Key is bound to a gateway' });
                }
                if (validKey) {
                    req.apiKey = validKey;
                    // Grant admin group to match existing authorization checks.
                    req.userId = validKey.id || `apikey:${apiKey}`;
                    req.userGroups = authJwt.adminGroups[0];
                    return next();
                }
            } catch (err) {
                runtime.logger.error(`api-key validation failed: ${err}`);
                return res.status(500).json({ error: 'unexpected_error', message: 'ApiKey validation failed' });
            }
            return res.status(401).json({ error: 'unauthorized_error', message: 'Invalid API Key' });
        }

        return authJwt.verifyToken(req, res, next);
    };
};
