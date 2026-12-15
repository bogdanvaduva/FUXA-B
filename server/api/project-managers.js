/**
 * The managers a REST request acts on (spec 021 TASK-013, design §3.2): the alarms, scripts and scheduler
 * of the project named in the `project` query (a project of runtimeProjects, or the open project), or of the
 * open project without it. A named project is checked against the user's project permission.
 */

'use strict';

const { canAccessProject } = require('./project-permission');
const authJwt = require('./jwt-helper');

/**
 * @param {*} runtime the runtime
 * @param {*} name project name of the request (query `project`), undefined for the open project
 * @param {*} permission permission of the user (checkGroupsFnc)
 * @returns {Promise<{ projectId, open, alarmsMgr, scriptsMgr, schedulerService, schedulerStorage, getProject, tagPermission }>}
 *          rejects { status, error, message } for an unknown, not running or forbidden project
 */
async function managersOf(runtime, name, permission) {
    const openProject = runtime.live && typeof runtime.live.runningProject === 'function' ? runtime.live.runningProject() : null;
    if (name === undefined || name === null || name === '' || (openProject && openProject.name === String(name))) {
        if (name && !(await _allowed(runtime, String(name), permission))) {
            throw _error(403, 'project_forbidden', `access to project '${name}' is denied`);
        }
        return openManagers(runtime);
    }
    name = String(name);
    const prt = runtime.projectRuntimes && typeof runtime.projectRuntimes.findByName === 'function'
        ? runtime.projectRuntimes.findByName(name) : null;
    if (!prt) {
        const pid = runtime.project && typeof runtime.project.getProjectIdByName === 'function'
            ? await runtime.project.getProjectIdByName(name) : null;
        if (pid === null || pid === undefined) {
            throw _error(404, 'project_not_found', `the project '${name}' does not exist`);
        }
        throw _error(409, 'project_not_running', `the project '${name}' does not run on this server`);
    }
    if (!(await _allowed(runtime, name, permission))) {
        throw _error(403, 'project_forbidden', `access to project '${name}' is denied`);
    }
    if (!prt.alarmsMgr && !prt.scriptsMgr && !prt.scheduler) {
        throw _error(409, 'project_not_running', `the project '${name}' runs without its managers (${(prt.info && prt.info().state) || 'unknown'})`);
    }
    return {
        projectId: prt.id,
        open: false,
        alarmsMgr: prt.alarmsMgr,
        scriptsMgr: prt.scriptsMgr,
        schedulerService: prt.scheduler,
        schedulerStorage: prt.context && prt.context.schedulerStorage,
        getProject: () => prt.context.project.getProject(),
        tagPermission: (prt.devices && prt.devices.tagPermission) || null
    };
}

/**
 * The managers of the open project (module singletons); tagPermission null means the default index
 */
function openManagers(runtime) {
    const openProject = runtime.live && typeof runtime.live.runningProject === 'function' ? runtime.live.runningProject() : null;
    return {
        projectId: openProject ? openProject.id : undefined,
        open: true,
        alarmsMgr: runtime.alarmsMgr,
        scriptsMgr: runtime.scriptsMgr,
        schedulerService: runtime.schedulerService,
        schedulerStorage: runtime.schedulerStorage,
        getProject: (pid, userPermission) => runtime.project.getProject(pid, userPermission),
        tagPermission: null
    };
}

async function _allowed(runtime, name, permission) {
    if (authJwt.haveAdminPermission(permission)) {
        return true;
    }
    const projectPermission = runtime.project && typeof runtime.project.getProjectPermission === 'function'
        ? await runtime.project.getProjectPermission(name) : null;
    return canAccessProject(permission, projectPermission, false);
}

function _error(status, error, message) {
    return { status: status, error: error, message: message };
}

/**
 * Express middleware: req.managers for the `project` query, or the error answer
 * @param {*} runtimeOf () => runtime
 * @param {*} permissionOf (req) => permission of the user
 */
function middleware(runtimeOf, permissionOf) {
    return function (req, res, next) {
        const runtime = runtimeOf();
        if (res.statusCode === 403) {
            // the token check failed: the handler answers it, nothing is resolved
            req.managers = openManagers(runtime);
            return next();
        }
        managersOf(runtime, req.query ? req.query.project : undefined, permissionOf(req)).then(managers => {
            req.managers = managers;
            next();
        }).catch(err => {
            const status = (err && err.status) || 400;
            res.status(status).json({ error: (err && err.error) || 'unexpected_error', message: (err && err.message) || String(err) });
        });
    };
}

module.exports = {
    managersOf: managersOf,
    openManagers: openManagers,
    middleware: middleware
};
