/**
 * 'api/project': Project API to GET/POST project data
 */

var express = require("express");
const authJwt = require('../jwt-helper');
const { canAccessProject } = require('../project-permission');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { normalizeRelativePath, resolveWithin } = require('../path-helper');
const revisionsModule = require('../../runtime/project/revisions');

// revisions of the project items: a save based on an outdated copy is refused (docs/specs/003-editing-together)
// (the project storage module is resolved at each call, the one the runtime uses)
const revisions = revisionsModule.create({
    getSection: (table, name, pid) => require('../../runtime/project/prjstorage').getSection(table, name, pid),
    withItemLock: (pid, key, fn) => require('../../runtime/project/prjstorage').withItemLock(pid, key, fn)
});

var runtime;
var secureFnc;
var checkGroupsFnc;

/**
 * Resolve the project scope of a request from ?projectId= / :projectId.
 * Accepts a project name or a numeric project id; undefined means the active project.
 * Rejects with { status, error, message } for an unknown project.
 */
function resolveProjectId(req) {
    const value = req.query?.projectId ?? req.params?.projectId;
    if (value === undefined || value === null || value === '') {
        return Promise.resolve(undefined);
    }
    const permission = typeof checkGroupsFnc === 'function' ? checkGroupsFnc(req) : undefined;
    const isAdmin = permission === -1 || permission === 255;
    return Promise.all([
        runtime.project.getProjectIdByName(String(value)),
        runtime.project.getProjectPermission(String(value))
    ]).then(([pid, projectPermission]) => {
        if (pid === null || pid === undefined) {
            throw { status: 404, error: 'project_not_found', message: `the project '${value}' does not exist` };
        }
        if (!canAccessProject(permission, projectPermission, isAdmin)) {
            throw { status: 403, error: 'project_forbidden', message: `access to project '${value}' is denied` };
        }
        // the active project is served by the runtime (in-memory data): no scope
        return typeof runtime.project.resolveRuntimeScope === 'function' ? runtime.project.resolveRuntimeScope(pid) : pid;
    });
}

/**
 * A project runtime (another project that runs, docs/specs/002-project-runtimes) reloads its devices
 */
function reloadProjectRuntime(pid) {
    if (runtime.projectRuntimes && typeof runtime.projectRuntimes.reloadProject === 'function') {
        runtime.projectRuntimes.reloadProject(pid).catch(err => {
            runtime.logger.error(`api project: reload of project runtime ${pid} failed: ${err && err.message ? err.message : err}`);
        });
    }
}

function isDeviceCmd(cmd) {
    const types = runtime.project.ProjectDataCmdType || {};
    return cmd === types.SetDevice || cmd === types.DelDevice;
}

function sendProjectError(res, err, action) {
    if (err && err.status) {
        return res.status(err.status).json({ error: err.error || 'project_failed', message: err.message });
    }
    const message = err && err.message ? err.message : String(err);
    res.status(400).json({ error: 'unexpected_error', message: message });
    runtime.logger.error(`api ${action}: ${message}`);
}

// Fall back to the unscoped methods when the project manager has no scoping support
function getProjectFor(pid, userId, permission, options) {
    if (pid === undefined || typeof runtime.project.getProjectScoped !== 'function') {
        return runtime.project.getProject(userId, permission, options);
    }
    return runtime.project.getProjectScoped(userId, permission, options, pid);
}
function getProjectViewFor(pid, viewId, permission) {
    if (pid === undefined || typeof runtime.project.getProjectViewScoped !== 'function') {
        return runtime.project.getProjectView(viewId, permission);
    }
    return runtime.project.getProjectViewScoped(viewId, permission, pid);
}
function setProjectFor(pid, content) {
    if (pid === undefined || typeof runtime.project.setProject !== 'function') {
        return runtime.project.setProject(content);
    }
    return runtime.project.setProject(content, pid);
}
function setProjectDataFor(pid, cmd, data) {
    return runtime.project.setProjectData(cmd, data, pid);
}

/**
 * Element visibility by database function (spec 008): identity of the request for the
 * function call, derived only from the authenticated session (never from the client).
 * Admin and security-off sessions pass the -1 admin marker, as permissions do today.
 */
function visibilityIdentity(req, permission) {
    let groups = 0;
    let roles = [];
    if (!runtime.settings || !runtime.settings.secureEnabled ||
        authJwt.haveAdminPermission(permission) || authJwt.haveAdminPermission(req && req.userGroups)) {
        groups = -1;
    } else if (typeof permission === 'number') {
        groups = permission;
    } else if (permission && typeof permission === 'object') {
        groups = Number(permission.groups) || 0;
        roles = (permission.info && Array.isArray(permission.info.roles)) ? permission.info.roles : [];
    }
    if ((!roles.length || !groups) && runtime.users && typeof runtime.users.getUserCache === 'function' && req && req.userId) {
        const cached = runtime.users.getUserCache(req.userId);
        if (cached) {
            if (!roles.length && cached.info && Array.isArray(cached.info.roles)) {
                roles = cached.info.roles;
            }
            if (!groups && typeof cached.groups === 'number') {
                groups = cached.groups;
            }
        }
    }
    return { username: (req && req.userId) || 'guest', groups: groups, roles: roles };
}

/**
 * Project argument for the visibility function: the public project name of the request
 * scope ('default' for the default project), resolved server-side.
 */
function visibilityProjectName(req) {
    // ?projectId= is always a project name: resolveProjectId looks it up by name, also an
    // all-digit one (passing the numeric row id instead would match no visibility row)
    const scoped = req && req.query ? req.query.projectId : undefined;
    if (typeof scoped === 'string' && scoped) {
        return scoped;
    }
    let current = null;
    try { current = require('../../runtime/project/prjstorage').getCurrent(); } catch (_) {}
    return (current && current.project) || 'default';
}

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function () {
        var prjApp = express();
        prjApp.use(function(req,res,next) {
            if (!runtime.project) {
                res.status(404).end();
            } else {
                next();
            }
        });

        /**
         * GET Project data
         * Take from project storage and reply
         */
        prjApp.get("/api/project", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
            const options = { lazyViews: runtime.settings.lazyViewLoading === true && req.query?.views === 'lazy' };
            resolveProjectId(req).then(pid => getProjectFor(pid, req.userId, permission, options)).then(result => {
                // res.header("Access-Control-Allow-Origin", "*");
                // res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
                if (result) {
                    if (!_isAdminRequest(req, permission)) {
                        result = _sanitizeProjectForViewer(result, permission);
                    }
                    res.json(result);
                } else {
                    res.status(404).end();
                    runtime.logger.error("api get project: Not Found!");
                }
            }).catch(function(err) {
                if (err && err.status) {
                    return sendProjectError(res, err, 'get project');
                }
                if (err && err.code) {
                    if (err.code !== 'ERR_HTTP_HEADERS_SENT') {
                        res.status(400).json({error:err.code, message: err.message});
                        runtime.logger.error("api get project: " + err.message);
                    }
                } else {
                    res.status(400).json({error:"unexpected_error", message: err});
                    runtime.logger.error("api get project: " + err);
                }
            });
        });

        /**
         * GET Project view data
         * Take one full view from project storage and reply
         */
        prjApp.get("/api/project/view/:id", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
            resolveProjectId(req).then(pid => getProjectViewFor(pid, req.params.id, permission)).then(result => {
                if (result) {
                    res.json(_isAdminRequest(req, permission) ? result : _sanitizeProjectForViewer({ hmi: { views: [result] } }).hmi.views[0]);
                } else {
                    res.status(404).end();
                    runtime.logger.error("api get project view: Not Found!");
                }
            }).catch(function(err) {
                if (err && err.status) {
                    return sendProjectError(res, err, 'get project view');
                }
                if (err && err.code) {
                    if (err.code !== 'ERR_HTTP_HEADERS_SENT') {
                        res.status(400).json({error:err.code, message: err.message});
                        runtime.logger.error("api get project view: " + err.message);
                    }
                } else {
                    res.status(400).json({error:"unexpected_error", message: err});
                    runtime.logger.error("api get project view: " + err);
                }
            });
        });

        /**
         * GET Element visibility decisions of a view (spec 008; views spec 017)
         * The bindings are derived from the stored view on the server; each bound function, view
         * or table is evaluated with the session identity; the client only receives booleans,
         * plus notEvaluated (SQLite: elements whose name exists nowhere, static Hide applies).
         * Evaluation failures answer fail-closed (evaluated with an empty map on PostgreSQL).
         */
        prjApp.get("/api/project/view/:id/visibility", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
            const prjstorage = require('../../runtime/project/prjstorage');
            resolveProjectId(req).then(pid => {
                return getProjectViewFor(pid, req.params.id, permission).then(view => {
                    if (!view) {
                        res.status(404).end();
                        runtime.logger.error("api get project view visibility: Not Found!");
                        return null;
                    }
                    const bindings = Object.entries(view.items || {})
                        .filter(([, item]) => item && typeof item.visibility?.fn === 'string' && item.visibility.fn.trim())
                        .map(([id, item]) => ({ id: id, fn: item.visibility.fn.trim() }));
                    const identity = visibilityIdentity(req, permission);
                    return prjstorage.evalElementVisibility(bindings, identity,
                        visibilityProjectName(req), view.id || req.params.id)
                        .then(result => res.json(result))
                        .catch(err => {
                            runtime.logger.error('api get project view visibility: ' + (err && err.message ? err.message : err));
                            let evaluated = false;
                            try {
                                const current = prjstorage.getCurrent();
                                evaluated = !!current && current.type === 'postgres';
                            } catch (_) {}
                            res.json({ evaluated: evaluated, visibility: {} });
                        });
                });
            }).catch(function(err) {
                if (err && err.status) {
                    return sendProjectError(res, err, 'get project view visibility');
                }
                runtime.logger.error("api get project view visibility: " + (err && err.message ? err.message : err));
                res.status(400).json({ error: 'unexpected_error', message: err && err.message ? err.message : String(err) });
            });
        });

        /**
         * POST Project data
         * Set to project storage
         */
        prjApp.post("/api/project", secureFnc, function(req, res, next) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api post project: Tocken Expired");
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api post project: Unauthorized");
            } else {
                let pid;
                resolveProjectId(req).then(_pid => { pid = _pid; return setProjectFor(pid, req.body); }).then(function(data) {
                    if (pid !== undefined) {
                        // another project than the one running: nothing to restart, but a project runtime
                        // that runs it reloads its devices (docs/specs/002-project-runtimes)
                        reloadProjectRuntime(pid);
                        return res.end();
                    }
                    // saved: answer even when the runtime fails to restart (logged by the runtime)
                    runtime.restart(true).catch(function(err) {
                        runtime.logger.error("api post project: runtime restart failed" + (err ? ': ' + (err.message || err) : ''));
                    }).then(function() {
                        res.end();
                    });
                }).catch(function(err) {
                    if (err && err.status) {
                        return sendProjectError(res, err, 'post project');
                    }
                    if (err && err.code) {
                        res.status(400).json({error:err.code, message: err.message});
                        runtime.logger.error("api post project: " + err.message);
                    } else {
                        res.status(400).json({error:"unexpected_error", message: err});
                        runtime.logger.error("api post project: " + err);
                    }
                });
            }
        });

        /**
         * POST Single Project data
         * Set the value (general/view/device/...) to project storage
         */
        prjApp.post("/api/projectData", secureFnc, function(req, res, next) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api post projectData: Tocken Expired");
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api post projectData: Unauthorized");
            } else {
                let pid;
                const cmd = req.body && req.body.cmd;
                const data = req.body && req.body.data;
                const rev = req.body && req.body.rev;
                const section = revisionsModule.sectionOf(cmd, data);
                const key = section ? revisionsModule.keyOf(section) : null;
                resolveProjectId(req).then(_pid => {
                    pid = _pid;
                    const save = async () => {
                        if (typeof rev === 'string' && section) {
                            const current = await revisions.revisionOf(section.table, section.name, pid);
                            // a delete of an item already deleted is not a conflict
                            if (current !== rev && !(section.remove && current === '')) {
                                throw { status: 409, error: 'conflict', message: `${key} was changed by someone else`, key: key, rev: current };
                            }
                        }
                        await setProjectDataFor(pid, cmd, data);
                        return section ? revisions.revisionOf(section.table, section.name, pid) : '';
                    };
                    // the check and the write of one item, one save after the other
                    return section ? revisions.withLock(`${pid === undefined ? '' : pid}:${key}`, save, { pid: pid, key: key }) : save();
                }).then(newRev => {
                    const answer = section ? { key: key, rev: newRev } : {};
                    if (pid !== undefined) {
                        // another project than the one running: the runtime must not apply it, a project
                        // runtime that runs it reloads its devices when they changed
                        if (isDeviceCmd(cmd)) {
                            reloadProjectRuntime(pid);
                        }
                        return res.json(answer);
                    }
                    // saved: the answer is the new revision even when the runtime fails to apply it
                    return Promise.resolve().then(() => runtime.update(cmd, data)).catch(err => {
                        runtime.logger.error(`api post projectData: runtime update failed: ${err && err.message || err}`);
                    }).then(() => {
                        res.json(answer);
                    });
                }).catch(function(err) {
                    if (err && err.status === 409) {
                        runtime.logger.warn(`api post projectData: ${err.message} (${req.userId || 'unknown'})`);
                        return res.status(409).json({ error: err.error, message: err.message, key: err.key, rev: err.rev });
                    }
                    if (err && err.status) {
                        return sendProjectError(res, err, 'post projectData');
                    }
                    if (err && err.code) {
                        res.status(400).json({error:err.code, message: err.message});
                        runtime.logger.error("api post projectData: " + err.message);
                    } else {
                        res.status(400).json({error:"unexpected_error", message: err});
                        runtime.logger.error("api post projectData: " + err);
                    }
                });
            }
        });

        /**
         * GET the revisions of the project items { revisions: { '<table>:<name>': rev } }
         * (docs/specs/003-editing-together), admin like the save
         */
        prjApp.get("/api/project/revisions", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api get project revisions: Tocken Expired");
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api get project revisions: Unauthorized");
            } else {
                resolveProjectId(req).then(pid => revisions.allRevisions(pid)).then(result => {
                    res.json({ revisions: result });
                }).catch(err => sendProjectError(res, err, 'get project revisions'));
            }
        });

        /**
         * GET Project demo data
         * Take the project demo file from server folder
         */
        prjApp.get("/api/projectdemo", secureFnc, function (req, res) {
            const data = runtime.project.getProjectDemo();
            // res.header("Access-Control-Allow-Origin", "*");
            // res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
            if (data) {
                res.json(data);
            } else {
                res.status(404).end();
                runtime.logger.error("api get project: Not Found!");
            }
        });

        /**
         * GET Device property like security
         * Take from project storage and reply
         */
        prjApp.get("/api/device", secureFnc, function(req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api get device: Tocken Expired");
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api get device: Unauthorized");
            } else {
                runtime.project.getDeviceProperty(req.query).then(result => {
                    // res.header("Access-Control-Allow-Origin", "*");
                    // res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
                    if (result) {
                        res.json(result);
                    } else {
                        res.end();
                    }
                }).catch(function(err) {
                    if (err && err.code) {
                        res.status(400).json({error:err.code, message: err.message});
                        runtime.logger.error("api get device: " + err.message);
                    } else {
                        res.status(400).json({error:"unexpected_error", message: err});
                        runtime.logger.error("api get device: " + err);
                    }
                });
            }
        });

        /**
         * POST Device property
         * Set to project storage
         */
        prjApp.post("/api/device", secureFnc, function(req, res, next) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api post device: Tocken Expired");
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api post device: Unauthorized");
            } else {
                runtime.project.setDeviceProperty(req.body.params).then(function(data) {
                    res.end();
                }).catch(function(err) {
                    if (err && err.code) {
                        res.status(400).json({error:err.code, message: err.message});
                        runtime.logger.error("api post device: " + err.message);
                    } else {
                        res.status(400).json({error:"unexpected_error", message: err});
                        runtime.logger.error("api post device: " + err);
                    }
                });
            }
        });

        /**
         * POST Upload file resource
         * images will be in media file saved
         */
        prjApp.post('/api/upload', secureFnc, function (req, res) {
            const permission = checkGroupsFnc(req);
            if (res.statusCode === 403) {
                runtime.logger.error("api get device: Tocken Expired");
                return;
            } else if (!authJwt.haveAdminPermission(permission)) {
                res.status(401).json({error:"unauthorized_error", message: "Unauthorized!"});
                runtime.logger.error("api get device: Unauthorized");
                return;
            }
            const file = req.body.resource;
            const destination = req.body.destination;
            try {
                let basedata = file.data;
                let encoding = {};
                // let basedata = file.data.replace(/^data:.*,/, '');
                // let basedata = file.data.replace(/^data:image\/png;base64,/, "");
                const rawFileName = typeof file.name === 'string' ? file.name : '';
                const safeFileName = normalizeRelativePath(rawFileName);
                const safeFullPath = normalizeRelativePath(file.fullPath || rawFileName);
                const relativePath = safeFullPath || safeFileName;
                if (!relativePath) {
                    res.status(400).json({error:"invalid_path", message: "Invalid upload path."});
                    return;
                }

                if (file.type !== 'svg') {
                    basedata = file.data.replace(/^data:.*,/, '');
                    encoding = {encoding: 'base64'};
                }
                const resolvedUpload = resolveWithin(runtime.settings.uploadFileDir, relativePath);
                if (!resolvedUpload) {
                    res.status(400).json({error:"invalid_path", message: "Invalid upload path."});
                    return;
                }
                let filePath = resolvedUpload.resolvedTarget;
                if (destination) {
                    const baseDir = process.versions.electron
                        ? (process.env.userDir || path.join(os.homedir(), '.fuxa'))
                        : runtime.settings.appDir;
                    const normalizedDestination = normalizeRelativePath(destination);
                    if (!normalizedDestination) {
                        res.status(400).json({error:"invalid_destination", message: "Invalid destination path."});
                        return;
                    }
                    const resolvedDestination = resolveWithin(baseDir, `_${normalizedDestination}`);
                    if (!resolvedDestination) {
                        res.status(400).json({error:"invalid_destination", message: "Invalid destination path."});
                        return;
                    }
                    const destinationDir = resolvedDestination.resolvedTarget;
                    const resolvedFile = resolveWithin(destinationDir, relativePath);
                    if (!resolvedFile) {
                        res.status(400).json({error:"invalid_path", message: "Invalid upload path."});
                        return;
                    }
                    filePath = resolvedFile.resolvedTarget;
                    const dir = path.dirname(filePath);
                    if (!fs.existsSync(dir)) {
                        fs.mkdirSync(dir, { recursive: true });
                    }
                }
                fs.writeFileSync(filePath, basedata, encoding);
                let result = {'location': runtime.settings.httpUploadFileStatic + '/' + relativePath };
                res.json(result);
            } catch (err) {
                if (err && err.code) {
                    res.status(400).json({error: err.code, message: err.message});
                    runtime.logger.error("api upload: " + err.message);
                } else {
                    res.status(400).json({error:"unexpected_error", message: err});
                    runtime.logger.error("api upload: " + err);
                }
            }
        });

        /**
         * POST IoTHTTP test request (device "Test read" button in the UI).
         * body: { deviceId, property, tag } -> runs one read and returns { ok, status, value, data }.
         * The credentials are taken from the device security storage, never from the request.
         */
        prjApp.post('/api/iothttp/test', secureFnc, async function (req, res) {
            const permission = checkGroupsFnc(req);
            if (!authJwt.haveAdminPermission(permission)) {
                return res.status(401).json({ error: 'unauthorized_error' });
            }
            try {
                const iothttp = require('../../runtime/devices/iothttp');
                const { deviceId, property, tag } = req.body || {};
                let security = null;
                if (deviceId) {
                    const stored = await runtime.project.getDeviceProperty({ query: 'security', name: deviceId });
                    if (stored && stored.value && stored.value !== 'null') {
                        security = JSON.parse(stored.value);
                    }
                }
                const result = await iothttp.testRequest({ property, tag, security });
                res.json(result);
            } catch (err) {
                res.status(500).json({ ok: false, error: (err && err.message) || 'unexpected_error' });
            }
        });

        return prjApp;
    }
}

function _isAdminRequest(req, permission) {
    if (!runtime.settings?.secureEnabled) {
        return true;
    }
    if (authJwt.isGuestUser(req.userId, req.userGroups)) {
        return false;
    }
    return req.userId === 'admin' || authJwt.haveAdminPermission(permission);
}

function _sanitizeProjectForViewer(project, permission) {
    const sanitized = JSON.parse(JSON.stringify(project));
    const sensitiveProperty = /(?:user.?name|pass(?:word|phrase)?|secret|token|credential|private.?key|certificate|\bcert\b|auth(?:entication|orization)?(?:header|token|key|password)?|api.?key|community|priv.?key)/i;

    if (Array.isArray(sanitized.recipes)) {
        const referencedRecipeIds = _getReferencedRecipeIds(sanitized.hmi, permission);
        sanitized.recipes = sanitized.recipes.filter(recipe => recipe && referencedRecipeIds.has(recipe.id));
    }
    if (Array.isArray(sanitized.recipes) && typeof runtime.checkPermission === 'function') {
        sanitized.recipes = sanitized.recipes.filter(recipe => {
            if (!recipe) return false;
            const recipePermission = runtime.checkPermission(permission, recipe, false, true);
            return recipePermission?.show !== false;
        });
    }
    if (Array.isArray(sanitized.scripts) && runtime.scriptsMgr?.isAuthorised) {
        sanitized.scripts = sanitized.scripts.filter(script => runtime.scriptsMgr.isAuthorised(script, permission));
    }

    function removeSensitiveProperties(value) {
        if (!value || typeof value !== 'object') {
            return;
        }
        for (const key of Object.keys(value)) {
            if (sensitiveProperty.test(key)) {
                delete value[key];
            } else if (typeof value[key] === 'string') {
                // Secrets may be embedded in query strings (for example, a device URL).
                value[key] = value[key].replace(/([?&](?:access[_-]?token|auth[_-]?token|token|api[_-]?key|apikey|secret|password|authorization)=)[^&#]*/gi, '$1[REDACTED]');
            } else {
                removeSensitiveProperties(value[key]);
            }
        }
    }

    // IoTHTTP: free JSON fields (headers, query, bodies, write template) are strings, so
    // removeSensitiveProperties does not look into them, and they may contain
    // credentials written in clear: the HMI runtime does not need them.
    for (const device of Object.values(sanitized.devices || {})) {
        if (device && device.type === 'IoTHTTP') {
            for (const key of ['headers', 'query', 'readBody', 'loginBody', 'loginHeaders']) {
                if (device.property) delete device.property[key];
            }
            for (const tag of Object.values(device.tags || {})) {
                // tag.options is usually an object, but the driver also accepts a JSON
                // string: parse it, otherwise the credentials inside would not be removed.
                let options = tag && tag.options;
                const wasString = typeof options === 'string';
                if (wasString) {
                    try { options = JSON.parse(options); } catch (_e) { options = null; }
                }
                const write = options && options.write;
                if (write) {
                    delete write.headers;
                    delete write.query;
                    delete write.template;
                    if (wasString) tag.options = JSON.stringify(options);
                }
            }
        }
    }
    removeSensitiveProperties(sanitized);
    // Receiver addresses are only needed for project configuration, not HMI runtime.
    for (const notification of Array.isArray(sanitized.notifications) ? sanitized.notifications : []) {
        if (notification && typeof notification === 'object') delete notification.receiver;
    }
    for (const report of Array.isArray(sanitized.reports) ? sanitized.reports : []) {
        if (report && typeof report === 'object') delete report.receiver;
    }
    if (Array.isArray(sanitized.scripts)) {
        for (const script of sanitized.scripts) {
            if (script && script.mode !== 'CLIENT') {
                delete script.code;
            }
            if (script && script.mode !== 'CLIENT' && Array.isArray(script.parameters)) {
                // Preserve ordinary runtime parameter values; redact values explicitly
                // identified as credentials while retaining binding name/type metadata.
                for (const parameter of script.parameters) {
                    if (parameter && typeof parameter === 'object' && sensitiveProperty.test(parameter.name || '')) {
                        delete parameter.value;
                    }
                }
            }
        }
    }
    return sanitized;
}

function _getReferencedRecipeIds(hmi, permission) {
    const recipeIds = new Set();
    for (const view of Array.isArray(hmi?.views) ? hmi.views : []) {
        for (const item of Object.values(view?.items || {})) {
            if (!item?.property?.recipeId) {
                continue;
            }
            if (typeof runtime.checkPermission === 'function') {
                const itemPermission = runtime.checkPermission(permission, item.property, false, true);
                if (itemPermission?.show === false) {
                    continue;
                }
            }
            recipeIds.add(item.property.recipeId);
        }
    }
    return recipeIds;
}

// shared with the Repeater 'FUXA Project DB' (api/daq): the same project data a viewer gets
module.exports.sanitizeProjectForViewer = _sanitizeProjectForViewer;
