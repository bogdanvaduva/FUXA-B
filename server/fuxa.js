'use strict';

var path = require('path');

const runtime = require('./runtime');
const api = require('./api');

var logger;
var version;
var settings;

function getVersion() {
    if (!version) {
        // <base>-<commit count> in a git checkout, the package.json version otherwise
        version = require(path.join(__dirname, 'version')).current();
    }
    return version;
}

module.exports = {
    init: function (httpServer, io, _settings, log, events) {
        settings = _settings;
        logger = log;
        runtime.init(io, api, settings, logger, events);
        api.init(httpServer, runtime);
    },
    start: function () {
        return runtime.start().then(function () {
            logger.info('FUXA-B started!');
        });
    },
    stop: function () {
        return runtime.stop().then(function () {
            logger.info('FUXA-B stopped!');
        })
    },
    /** process end: give up the high availability lease (docs/specs/004-high-availability) */
    shutdown: function () {
        return runtime.shutdown ? runtime.shutdown() : Promise.resolve();
    },

    version: getVersion,
    get httpApi() { return api.apiApp },
};