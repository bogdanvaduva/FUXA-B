'use strict';

/**
 * Return the stored API key record matching `apiKey` if it is enabled and not expired, else null.
 * Shared by the HTTP middleware (x-api-key) and the gateway hub (WebSocket handshake).
 */
module.exports = async function findValidApiKey(runtime, apiKey) {
    if (!apiKey || typeof apiKey !== 'string' || !runtime || !runtime.apiKeys) {
        return null;
    }
    const stored = await runtime.apiKeys.getApiKeys();
    const now = Date.now();
    return stored.find(k => {
        if (!k || k.key !== apiKey || k.enabled === false) {
            return false;
        }
        if (!k.expires) {
            return true;
        }
        const expiresAt = new Date(k.expires).getTime();
        return !isNaN(expiresAt) && expiresAt > now;
    }) || null;
};
