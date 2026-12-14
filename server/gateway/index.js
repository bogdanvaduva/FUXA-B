/**
 * Start FUXA as a gateway (settings.role 'gateway' or FUXA_ROLE=gateway), called by main.js instead of
 * the web server: no editor, no project, no DAQ; only the devices the main server assigns to it.
 */

'use strict';

const gatewaySettings = require('./settings');
const agentModule = require('./agent');

async function run(settings, logger, version) {
    let gw;
    try {
        gw = gatewaySettings.resolve(settings);
    } catch (err) {
        logger.error(err.message);
        process.exit(1);
    }
    if (!gw.apiKey) {
        logger.warn(`gateway '${gw.id}': no API key (settings.gateway.apiKey / FUXA_GATEWAY_APIKEY), accepted only by a main server without security`);
    }
    (gw.invalidPlugins || []).forEach(item => {
        logger.error(`gateway '${gw.id}': plugin '${item}' of the local list is not a valid name@version, ignored`);
    });
    if (gw.plugins && gw.plugins.length) {
        logger.info(`gateway '${gw.id}': local plugins ${gw.plugins.map(entry => `${entry.name}@${entry.version}`).join(', ')}`);
    }
    const plugins = require('../runtime/plugins');
    try {
        await plugins.init(settings, logger);
    } catch (err) {
        logger.warn(`gateway '${gw.id}': plugins init failed, devices that need a plugin will not start: ${err.message || err}`);
    }
    const Device = require('../runtime/devices/device');
    const agent = agentModule.create({ settings, gateway: gw, logger, plugins, Device, version });
    logger.info(`FUXA-B gateway '${gw.id}' -> ${gw.url}`);
    agent.start();

    const shutdown = function () {
        logger.info(`gateway '${gw.id}' stop`);
        const timer = setTimeout(() => process.exit(0), 5000);
        agent.stop().catch(() => { }).then(() => {
            clearTimeout(timer);
            process.exit(0);
        });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('uncaughtException', function (err) {
        logger.error(err && err.stack ? err.stack : err);
    });
    return agent;
}

module.exports = {
    run,
    isGateway: gatewaySettings.isGateway,
};
