/**
 * 'api/project': API server initialization and general GET/POST
 */

const fs = require('fs');
var express = require('express');
var morgan = require('morgan');
var bodyParser = require('body-parser');
const authJwt = require('./jwt-helper');
const rateLimit = require("express-rate-limit");

var prjApi = require('./projects');
var authApi = require('./auth');
var oidcApi = require('./auth/oidc');
var projectStorageApi = require('./project-storage');
var projectListApi = require('./project-list');
var usersApi = require('./users');
var apiKeysApi = require('./apikeys');
var gatewaysApi = require('./gateways');
var liveApi = require('./live');
var haApi = require('./ha');
var scaleApi = require('./scale');
const scaleSettings = require('../runtime/scale/settings');
var serverSettingsApi = require('./server-settings');
const serverSettings = require('../runtime/server-settings');
var alarmsApi = require('./alarms');
var pluginsApi = require('./plugins');
var diagnoseApi = require('./diagnose');
var scriptsApi = require('./scripts');
var resourcesApi = require('./resources');
var daqApi = require('./daq');
var schedulerApi = require('./scheduler');
var recipesApi = require('./recipes');
var commandApi = require('./command');
const reports = require('../dist/reports.service');
const reportsApi = new reports.ReportsApiService();
const verifyApiOrToken = require('./apikeys/verify-api-or-token');
const utils = require('../runtime/utils');
const daqConnection = require('../runtime/storage/daq-connection');

const version = '1.0.0';

var apiApp;
var server;
var runtime;

function init(_server, _runtime) {
    server = _server;
    runtime = _runtime;

    return new Promise(function (resolve, reject) {
        if (runtime.settings.disableServer !== false) {
            apiApp = express();

			if (runtime.settings.logApiLevel !== 'none') {
				apiApp.use(morgan(['combined', 'common', 'dev', 'short', 'tiny'].
				includes(runtime.settings.logApiLevel) ? runtime.settings.logApiLevel : 'combined'));
			}

            var maxApiRequestSize = runtime.settings.apiMaxLength || '100mb';
            apiApp.use(bodyParser.json({limit:maxApiRequestSize}));
            apiApp.use(bodyParser.urlencoded({limit:maxApiRequestSize, extended: true}));
            authJwt.init(runtime.settings.secureEnabled, runtime.settings.secretCode, runtime.settings.tokenExpiresIn);
            const authMiddleware = verifyApiOrToken(runtime);

            const authLimiter = rateLimit({
                windowMs: runtime.settings.authRateLimitWindowMs || 5 * 60 * 1000,
                max: runtime.settings.authRateLimitMax || 100,
                skip: (req) => req.path !== '/api/signin' && req.path !== '/api/refresh'
            });

            const limiter = rateLimit({
                windowMs: runtime.settings.apiRateLimitWindowMs || 5 * 60 * 1000,
                max: runtime.settings.apiRateLimitMax || 1000,
                skip: (req) => req.path === '/api/version'
            });

            // Apply before route handlers so sub-routers are covered too.
            apiApp.use(authLimiter);
            apiApp.use(limiter);
            // scaled mode: a worker serves only its health and the scale status (spec 021 design §4.1)
            apiApp.use(workerOnlyRoutes(runtime));

            prjApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(prjApi.app());
            usersApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(usersApi.app());
            projectStorageApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(projectStorageApi.app());
            projectListApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(projectListApi.app());
            alarmsApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(alarmsApi.app());
            authApi.init(runtime, authJwt.secretCode, authJwt.tokenExpiresIn, runtime.settings.enableRefreshCookieAuth, runtime.settings.refreshTokenExpiresIn);
            apiApp.use(authApi.app());
            oidcApi.init(runtime, authApi);
            apiApp.use(oidcApi.app());
            pluginsApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(pluginsApi.app());
            diagnoseApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(diagnoseApi.app());
            daqApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(daqApi.app());
            schedulerApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(schedulerApi.app());
            recipesApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(recipesApi.app());
            scriptsApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(scriptsApi.app());
            resourcesApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(resourcesApi.app());
            commandApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(commandApi.app());
            reportsApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(reportsApi.app());
            apiKeysApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(apiKeysApi.app());
            gatewaysApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(gatewaysApi.app());
            liveApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(liveApi.app());
            haApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(haApi.app());
            scaleApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(scaleApi.app());
            serverSettingsApi.init(runtime, authMiddleware, verifyGroups);
            apiApp.use(serverSettingsApi.app());

            apiApp.use((err, req, res, next) => {
                if (err?.type === 'entity.too.large') {
                    return res.status(413).json({
                        message: `The submitted content exceeds the maximum allowed size (${maxApiRequestSize})`
                    });
                }
                next(err);
            });

            /**
             * GET Server setting data
             */
            apiApp.get('/api/version', function (req, res) {
                res.json(version);
            });

            /**
             * GET Server setting data
             */
            apiApp.get('/api/settings', authMiddleware, function (req, res) {
                if (runtime.settings) {
                    const permission = verifyGroups(req);
                    const admin = authJwt.haveAdminPermission(permission);
                    const tosend = admin
                        ? getSanitizedSettings(runtime.settings)
                        : getPublicSettings(runtime.settings);
                    if (admin) {
                        // DAQ "use the project's connection": used, or SQLite while the project storage isn't PostgreSQL
                        tosend.daqstoreStatus = { projectConnection: daqConnection.status(runtime.settings) };
                    }
                    // res.header("Access-Control-Allow-Origin", "*");
                    // res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
                    res.json(tosend);
                } else {
                    res.status(404).end();
                    runtime.logger.error('api get settings: Value Not Found!');
                }
            });

            /**
             * POST Server user settings
             */
            apiApp.post("/api/settings", authMiddleware, function(req, res, next) {
                const permission = verifyGroups(req);
                if (res.statusCode === 403) {
                    runtime.logger.error("api post settings: Tocken Expired");
                } else if (!authJwt.haveAdminPermission(permission)) {
                    res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                    runtime.logger.error("api post settings: Unauthorized");
                } else {
                    try {
                        if (req.body.smtp && !req.body.smtp.password && runtime.settings.smtp && runtime.settings.smtp.password) {
                            req.body.smtp.password = runtime.settings.smtp.password;
                        }
                        if (req.body.daqstore) {
                            req.body.daqstore.credentials = mergeDaqCredentials(req.body.daqstore.credentials, runtime.settings.daqstore?.credentials);
                            if (req.body.daqstore.type === 'postgresql' && req.body.daqstore.useProjectConnection === true) {
                                // the project storage connection (spec 005): only the table name, never a project table
                                if (daqConnection.isProjectTable(req.body.daqstore.tableName)) {
                                    return res.status(400).json({ error: 'invalid_table', message: `'${req.body.daqstore.tableName}' is a project table, choose another DAQ table name` });
                                }
                                delete req.body.daqstore.url;
                                delete req.body.daqstore.database;
                                delete req.body.daqstore.schema;
                                delete req.body.daqstore.credentials;
                            }
                        }
                        // the project storage is changed only with /api/project-storage/switch (copy of the project),
                        // the scaling settings only with /api/scale/settings (spec 022)
                        delete req.body.storage;
                        scaleSettings.KEYS.forEach(key => delete req.body[key]);
                        // and the server settings only with /api/server-settings, in their own section (spec 023 ADR-001)
                        delete req.body[serverSettings.SECTION];
                        serverSettings.KEYS.forEach(key => delete req.body[key]);
                        let savedUser = {};
                        try {
                            if (fs.existsSync(runtime.settings.userSettingsFile)) {
                                const saved = JSON.parse(fs.readFileSync(runtime.settings.userSettingsFile, 'utf8'));
                                savedUser = saved;
                                if (saved[serverSettings.SECTION] !== undefined) {
                                    req.body[serverSettings.SECTION] = saved[serverSettings.SECTION];
                                }
                                if (saved.storage) {
                                    req.body.storage = saved.storage;
                                }
                                scaleSettings.KEYS.forEach(key => {
                                    if (saved[key] !== undefined) {
                                        req.body[key] = saved[key];
                                    }
                                });
                            }
                        } catch (err) {
                            runtime.logger.warn(`api post settings: cannot read the saved storage settings ${err}`);
                        }
                        if (!req.body.secretCode && runtime.settings.secretCode) {
                            req.body.secretCode = runtime.settings.secretCode;
                        }
                        if (req.body.secureEnabled && !req.body.secretCode) {
                            req.body.secretCode = utils.generateSecretCode();
                            runtime.logger.warn('Generated random JWT secret because secureEnabled=true and no secretCode was provided.');
                        }
                        // single sign-on of the next start must still pass the start check (spec 023 ADR-003)
                        const nextOidc = serverSettings.next(runtime.settings, savedUser).oidc;
                        const oidcConflicts = serverSettings.oidcErrors(nextOidc, {
                            secureEnabled: !!req.body.secureEnabled,
                            enableRefreshCookieAuth: utils.isNullOrUndefined(req.body.enableRefreshCookieAuth)
                                ? !!runtime.settings.enableRefreshCookieAuth : !!req.body.enableRefreshCookieAuth,
                            userRole: !!req.body.userRole
                        });
                        if (oidcConflicts.length) {
                            runtime.logger.warn('api post settings: refused, single sign-on would not start: ' + oidcConflicts.map(e => e.message).join('; '));
                            return res.status(400).json({
                                error: 'oidc_conflict',
                                message: 'Single sign-on is on and would stop bSCADA from starting: ' + oidcConflicts.map(e => e.message).join('; '),
                                errors: oidcConflicts
                            });
                        }
                        const prevAuth = {
                            secureEnabled: runtime.settings.secureEnabled,
                            tokenExpiresIn: runtime.settings.tokenExpiresIn,
                            enableRefreshCookieAuth: runtime.settings.enableRefreshCookieAuth,
                            refreshTokenExpiresIn: runtime.settings.refreshTokenExpiresIn,
                            secretCode: runtime.settings.secretCode
                        };
                        if (req.body.nodeRedEnabled === true &&
                            utils.isNullOrUndefined(req.body.nodeRedAuthMode) &&
                            runtime.settings.nodeRedEnabled === false) {
                            req.body.nodeRedAuthMode = 'secure';
                        }
                        fs.writeFileSync(runtime.settings.userSettingsFile, JSON.stringify(req.body, null, 4));
                        mergeUserSettings(req.body);
                        if (prevAuth.secureEnabled !== runtime.settings.secureEnabled ||
                            prevAuth.tokenExpiresIn !== runtime.settings.tokenExpiresIn ||
                            prevAuth.enableRefreshCookieAuth !== runtime.settings.enableRefreshCookieAuth ||
                            prevAuth.refreshTokenExpiresIn !== runtime.settings.refreshTokenExpiresIn ||
                            prevAuth.secretCode !== runtime.settings.secretCode) {
                            authJwt.init(runtime.settings.secureEnabled, runtime.settings.secretCode, runtime.settings.tokenExpiresIn);
                            authApi.init(runtime, authJwt.secretCode, authJwt.tokenExpiresIn, runtime.settings.enableRefreshCookieAuth, runtime.settings.refreshTokenExpiresIn);
                        }
                        // security turned on or new secret: the signed in users sign in again (spec 006 FR-5)
                        const signOut = (!prevAuth.secureEnabled && runtime.settings.secureEnabled) || prevAuth.secretCode !== runtime.settings.secretCode;
                        // the security settings go with the users (PostgreSQL users store: every FUXA of the schema)
                        Promise.resolve().then(() => typeof runtime.saveSecurity === 'function' ? runtime.saveSecurity() : false).catch(function (err) {
                            runtime.logger.error("api post settings: security settings not stored with the users: " + (err && err.message ? err.message : err));
                        }).then(function () {
                            if (signOut && typeof runtime.signOutUsers === 'function') {
                                runtime.signOutUsers();
                            }
                            return runtime.restart(true);
                        }).catch(function(err) {
                            runtime.logger.error("api post settings: runtime restart failed" + (err ? ': ' + (err.message || err) : ''));
                        }).then(function() {
                            res.end();
                        });
                    } catch (err) {
                        res.status(400).json({ error: "unexpected_error", message: err });
                        runtime.logger.error("api post settings: " + err);
                    }
                }
            });

            /**
             * GET Heartbeat to check token
             */
            apiApp.post('/api/heartbeat', authMiddleware, async function (req, res) {

                if (!runtime.settings.secureEnabled) {
                    return res.end();
                }

                if (req.body.params) {

                    if (!req.isAuthenticated) {
                        // guest → NON puo rinnovare token
                        return res.status(200).json({
                            message: 'guest'
                        });
                    }

                    const currentUser = await getCurrentTokenUser(req);
                    if (!currentUser) {
                        return res.status(401).json({ error: 'unauthorized_error', message: 'Unauthorized!' });
                    }

                    req.userGroups = currentUser.groups;
                    const token = authJwt.getNewTokenFromRequest(req);
                    return res.status(200).json({
                        message: 'tokenRefresh',
                        token,
                        data: currentUser
                    });
                }

                // Guest heartbeat
                if (req.userId === 'guest') {
                    return res.status(200).json({
                        message: 'guest',
                        token: authJwt.getGuestToken()
                    });
                }

                return res.end();
            });

            runtime.logger.info('api: init successful!', true);
        } else {
        }
        resolve();
    });
}

/**
 * Scaled mode, role worker (spec 021 FR-10): only /api/ha/health, /api/scale/* and /api/version answer,
 * every other API route answers 503 (the views and the editor use the front servers)
 */
function workerOnlyRoutes(runtime) {
    const allowed = /^\/api\/(ha\/health|scale\/|version$)/;
    return function (req, res, next) {
        const scale = runtime && runtime.scale;
        if (scale && scale.enabled && !scale.isFront() && !allowed.test(req.path)) {
            return res.status(503).json({ error: 'worker_node', message: 'This server is a worker of the scaled mode: use a front server' });
        }
        next();
    };
}

function getPublicSettings(settings) {
    const tosend = getSanitizedSettings(settings);
    if (tosend.smtp) {
        delete tosend.smtp.host;
        delete tosend.smtp.port;
        delete tosend.smtp.username;
    }
    if (tosend.daqstore) {
        delete tosend.daqstore.credentials;
        delete tosend.daqstore.url;
        delete tosend.daqstore.host;
        delete tosend.daqstore.configurationString;
    }
    if (tosend.storage) {
        // project storage connection: type only
        tosend.storage = { type: tosend.storage.type };
    }
    if (tosend.oidc) {
        // the login dialog uses /api/auth/oidc/metadata
        tosend.oidc = { enabled: tosend.oidc.enabled === true };
    }
    // the scaling settings are for administrators only (spec 022)
    delete tosend.scale;
    return tosend;
}

/**
 * DAQ credentials to save, as the project storage PostgreSQL login: the client never receives the
 * password/token, an empty (or missing) one keeps the saved one; a missing user name keeps the saved one,
 * an empty one removes it
 * @param {*} requested credentials from the editor { username, password, token, passwordSet, tokenSet }
 * @param {*} saved credentials in use
 */
function mergeDaqCredentials(requested, saved) {
    const result = {};
    const from = requested || {};
    const current = saved || {};
    if (typeof from.username === 'string') {
        if (from.username) {
            result.username = from.username;
        }
    } else if (current.username) {
        result.username = current.username;
    }
    ['password', 'token'].forEach(field => {
        if (typeof from[field] === 'string' && from[field]) {
            result[field] = from[field];
        } else if (current[field]) {
            result[field] = current[field];
        }
    });
    return result;
}

function getSanitizedSettings(settings) {
    return utils.getSanitizedSettings(settings);
}

function mergeUserSettings(settings) {
    if (settings.language) {
        runtime.settings.language = settings.language;
    }
    if (!utils.isNullOrUndefined(settings.hideEditorOnboarding)) {
        runtime.settings.hideEditorOnboarding = settings.hideEditorOnboarding;
    }
    if (settings.editorSectionMessages) {
        runtime.settings.editorSectionMessages = Object.assign(
            {},
            runtime.settings.editorSectionMessages || {},
            settings.editorSectionMessages
        );
    }
    runtime.settings.broadcastAll = settings.broadcastAll;
    if (!utils.isNullOrUndefined(settings.lazyViewLoading)) {
        runtime.settings.lazyViewLoading = settings.lazyViewLoading;
    }
    // the rate limits and the unsafe Node-RED modules are server settings (spec 023): read at start only
    runtime.settings.secureEnabled = settings.secureEnabled;
    if (!utils.isNullOrUndefined(settings.secureOnlyEditor)) {
        runtime.settings.secureOnlyEditor = settings.secureOnlyEditor;
    }
    runtime.settings.logFull = settings.logFull;
    runtime.settings.userRole = settings.userRole;
    runtime.settings.nodeRedEnabled = settings.nodeRedEnabled;
    if (!utils.isNullOrUndefined(settings.nodeRedAuthMode)) {
        runtime.settings.nodeRedAuthMode = settings.nodeRedAuthMode;
    }
    if (!utils.isNullOrUndefined(settings.enableRefreshCookieAuth)) {
        runtime.settings.enableRefreshCookieAuth = settings.enableRefreshCookieAuth;
    }
    if (!utils.isNullOrUndefined(settings.refreshTokenExpiresIn)) {
        runtime.settings.refreshTokenExpiresIn = settings.refreshTokenExpiresIn;
    }
    runtime.settings.swaggerEnabled = settings.swaggerEnabled;
    if (settings.secretCode) {
        runtime.settings.secretCode = settings.secretCode;
    }
    if (settings.secureEnabled) {
        runtime.settings.tokenExpiresIn = settings.tokenExpiresIn;
        runtime.settings.enableRefreshCookieAuth = settings.enableRefreshCookieAuth;
        runtime.settings.refreshTokenExpiresIn = settings.refreshTokenExpiresIn;
    }
    if (settings.smtp) {
        runtime.settings.smtp = settings.smtp;
    }
    if (settings.daqstore) {
        runtime.settings.daqstore = settings.daqstore;
    }
    if (settings.alarms) {
        runtime.settings.alarms = settings.alarms;
    }
    if (settings.logs) {
        runtime.settings.logs = settings.logs;
    }
}

async function getCurrentTokenUser(req) {
    if (!req.isAuthenticated || authJwt.isGuestUser(req.userId, req.userGroups)) {
        return null;
    }

    try {
        const users = await runtime.users.getUsers({ username: req.userId });
        if (users && users.length && (!utils.isNullOrUndefined(users[0].groups) || runtime.settings.userRole)) {
            return {
                username: users[0].username,
                fullname: users[0].fullname,
                groups: utils.isNullOrUndefined(users[0].groups) ? 0 : users[0].groups,
                info: users[0].info
            };
        }
    } catch (err) {
        runtime.logger.error(`api heartbeat: user lookup failed ${err}`);
    }

    return null;
}

function verifyGroups(req) {
    if (runtime.settings && runtime.settings.secureEnabled) {
        if (req.apiKey) {
            return authJwt.adminGroups[0];
        }
        if (req.tokenExpired) {
            return (runtime.settings.userRole) ? null : 0;
        }
        const userInfo = runtime.users.getUserCache(req.userId);
        if (req.isAuthenticated && !authJwt.isGuestUser(req.userId, req.userGroups) && !userInfo) {
            return null;
        }
        return (runtime.settings.userRole && req.userId !== 'admin') ? userInfo : userInfo ? userInfo.groups : req.userGroups;
    } else {
        return authJwt.adminGroups[0];
    }
}

function start() {
}

function stop() {
}

/**
 * Initialize the authentication again from runtime.settings (security settings applied from the users store,
 * docs/specs/006-security-in-project-store)
 */
function reloadAuth() {
    if (!runtime || !runtime.settings) {
        return;
    }
    authJwt.init(runtime.settings.secureEnabled, runtime.settings.secretCode, runtime.settings.tokenExpiresIn);
    authApi.init(runtime, authJwt.secretCode, authJwt.tokenExpiresIn, runtime.settings.enableRefreshCookieAuth, runtime.settings.refreshTokenExpiresIn);
}

module.exports = {
    init: init,
    reloadAuth: reloadAuth,
    start: start,
    stop: stop,

    get apiApp() { return apiApp; },
    get server() { return server; },
    get authJwt() { return authJwt; },
    _getPublicSettings: getPublicSettings,
    _getSanitizedSettings: getSanitizedSettings,
    _mergeDaqCredentials: mergeDaqCredentials,
    _workerOnlyRoutes: workerOnlyRoutes
};
