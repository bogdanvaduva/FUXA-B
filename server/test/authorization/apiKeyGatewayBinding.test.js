'use strict';

/**
 * An API key bound to a gateway id is that gateway's connection credential: the REST API
 * refuses it, so a key stored on an edge device does not open the admin API of the main
 * server. Unbound keys still grant admin.
 */

const assert = require('assert');
const verifyApiOrToken = require('../../api/apikeys/verify-api-or-token');

function call(runtime, headers) {
    const middleware = verifyApiOrToken(runtime);
    return new Promise(resolve => {
        const req = { headers };
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            json(body) { resolve({ next: false, status: this.statusCode, body, req }); },
        };
        middleware(req, res, () => resolve({ next: true, req }));
    });
}

describe('API key bound to a gateway on the REST API', function () {
    const runtime = {
        settings: { secureEnabled: true },
        logger: { error() { } },
        apiKeys: {
            getApiKeys: async () => [
                { id: 'k-bound', key: 'bound-key', enabled: true, gateway: 'gw1' },
                { id: 'k-free', key: 'free-key', enabled: true },
            ],
        },
    };

    it('refuses a key bound to a gateway with 403', async function () {
        const result = await call(runtime, { 'x-api-key': 'bound-key' });
        assert.strictEqual(result.next, false);
        assert.strictEqual(result.status, 403);
        assert.strictEqual(result.req.apiKey, undefined);
    });

    it('still accepts an unbound key as admin', async function () {
        const result = await call(runtime, { 'x-api-key': 'free-key' });
        assert.strictEqual(result.next, true);
        assert.strictEqual(result.req.apiKey.id, 'k-free');
    });

    it('still answers 401 for an unknown key', async function () {
        const result = await call(runtime, { 'x-api-key': 'nope' });
        assert.strictEqual(result.status, 401);
    });
});
