/**
 * 'api/project-list' (/api/projects): several projects in one FUXA, one store each (SQLite file / PostgreSQL schema),
 *  one in use at a time for the whole server (settings.storage.project), admin only
 *  GET  /api/projects              { active, type, projects: [{ name, store, active }] } (name 'default': the default project)
 *  POST /api/projects              { name, title, mode: 'empty' | 'copy' } new project (empty, or a copy of the
 *                                  current one) in the storage type in use, then open it
 *  POST /api/projects/:name/open   open the project (save settings.storage.project, reload the project)
 */

'use strict';

const express = require('express');
const prjstorage = require('../../runtime/project/prjstorage');
const projectName = require('../../runtime/project/storage/project-name');
const projectStorageApi = require('../project-storage');
const { canAccessProject } = require('../project-permission');

var runtime;
var secureFnc;
var checkGroupsFnc;

/**
 * settings.storage with the project (name '' or 'default': the default project)
 */
function storageWithProject(name) {
    const storage = Object.assign({}, runtime.settings.storage || { type: 'sqlite' });
    if (name && name !== projectName.DEFAULT_PROJECT) {
        storage.project = name;
    } else {
        delete storage.project;
    }
    return storage;
}

function publicName(name) {
    return name || projectName.DEFAULT_PROJECT;
}

function sendError(res, err, name) {
    const message = err && err.message ? err.message : String(err);
    runtime.logger.error(`api ${name} failed: ${message}`);
    res.status(err && err.status || 400).json({ error: err && err.error || 'project_failed', message: message });
}

module.exports = {
    init: function (_runtime, _secureFnc, _checkGroupsFnc) {
        runtime = _runtime;
        secureFnc = _secureFnc;
        checkGroupsFnc = _checkGroupsFnc;
    },
    app: function () {
        var projectsApp = express();
        projectsApp.use(function (req, res, next) {
            if (!runtime.project) {
                res.status(404).end();
            } else {
                next();
            }
        });

        projectsApp.get('/api/projects', secureFnc, async function (req, res) {
            // Any authenticated user may list projects; the list is filtered by per-project permission.
            const permission = typeof checkGroupsFnc === 'function' ? checkGroupsFnc(req) : undefined;
            const isAdmin = permission === -1 || permission === 255;
            try {
                const projects = await prjstorage.listProjects();
                const current = prjstorage.getCurrent() || {};
                const visible = [];
                for (const prj of projects) {
                    const pp = await prjstorage.getProjectPermission(prj.name || projectName.DEFAULT_PROJECT);
                    if (!canAccessProject(permission, pp, isAdmin)) {
                        continue;
                    }
                    visible.push({ name: publicName(prj.name), title: prj.title || publicName(prj.name), store: prj.store, active: prj.active });
                }
                res.json({
                    active: publicName(current.project),
                    type: current.type,
                    switching: projectStorageApi.isSwitching(),
                    projects: visible,
                });
            } catch (err) {
                sendError(res, err, 'get projects');
            }
        });

        projectsApp.post('/api/projects', secureFnc, async function (req, res) {
            if (!projectStorageApi.checkAdmin(req, res, 'post projects')) {
                return;
            }
            const name = req.body && req.body.name;
            const mode = (req.body && req.body.mode) || 'empty';
            if (!projectName.isValidProjectName(name) || name === projectName.DEFAULT_PROJECT) {
                return res.status(400).json({ error: 'invalid_name', message: `project name not valid: letters, digits and _ only, max 40, not '${projectName.DEFAULT_PROJECT}'` });
            }
            if (mode !== 'empty' && mode !== 'copy') {
                return res.status(400).json({ error: 'invalid_mode', message: "mode must be 'empty' or 'copy'" });
            }
            try {
                const existing = await prjstorage.listProjects();
                if (existing.some(prj => prj.name === name)) {
                    return res.status(409).json({ error: 'project_exists', message: `the project '${name}' already exists` });
                }
                const title = typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim() : name;
                const options = mode === 'empty' ? { empty: true, title: title }
                    : mode === 'copy' ? { copy: true } : {};
                const result = await projectStorageApi.runSwitch(storageWithProject(name), options);
                runtime.logger.info(`api projects: project '${name}' created (${mode}) and opened by ${req.userId || 'unknown'}`, true);
                res.json({ ok: true, name: name, rows: result.rows, to: result.to });
            } catch (err) {
                sendError(res, err, 'post projects');
            }
        });

        // Set/clear the access permission of a project (admin only).
        // Body: { permission: null | { groups: <bitmask>, roles: <string[]> } }
        projectsApp.put('/api/projects/:name/permission', secureFnc, async function (req, res) {
            if (!projectStorageApi.checkAdmin(req, res, 'put projects/permission')) {
                return;
            }
            const name = req.params.name;
            try {
                const existing = await prjstorage.listProjects();
                if (!existing.some(prj => publicName(prj.name) === name)) {
                    return res.status(404).json({ error: 'project_not_found', message: `the project '${name}' does not exist` });
                }
                const permission = req.body && req.body.permission;
                if (permission !== null && permission !== undefined &&
                    (typeof permission !== 'object' || Array.isArray(permission))) {
                    return res.status(400).json({ error: 'invalid_permission', message: 'permission must be null or an object' });
                }
                await prjstorage.setProjectPermission(name, permission);
                runtime.logger.info(`api projects: permission of '${name}' set by ${req.userId || 'unknown'}`, true);
                res.json({ ok: true, name: name, permission: permission || null });
            } catch (err) {
                sendError(res, err, 'put projects/permission');
            }
        });

        // Rename a project (and/or change its title). The default project cannot be renamed.
        projectsApp.put('/api/projects/:name', secureFnc, async function (req, res) {
            if (!projectStorageApi.checkAdmin(req, res, 'put projects/rename')) {
                return;
            }
            const name = req.params.name;
            const newName = req.body && req.body.name;
            if (!projectName.isValidProjectName(newName) || newName === projectName.DEFAULT_PROJECT) {
                return res.status(400).json({ error: 'invalid_name', message: `project name not valid: letters, digits and _ only, max 40, not '${projectName.DEFAULT_PROJECT}'` });
            }
            try {
                const existing = await prjstorage.listProjects();
                if (!existing.some(prj => publicName(prj.name) === name)) {
                    return res.status(404).json({ error: 'project_not_found', message: `the project '${name}' does not exist` });
                }
                const title = typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim() : newName;
                await prjstorage.renameProject(name === projectName.DEFAULT_PROJECT ? projectName.DEFAULT_PROJECT : name, newName, title);
                // if the renamed project is in use, persist the new name in the settings
                const current = prjstorage.getCurrent() || {};
                if ((current.project || projectName.DEFAULT_PROJECT) === name) {
                    const storage = Object.assign({}, runtime.settings.storage || { type: 'sqlite' }, { project: newName });
                    runtime.settings.storage = storage;
                    projectStorageApi.persistStorage(storage);
                }
                runtime.logger.info(`api projects: project '${name}' renamed to '${newName}' by ${req.userId || 'unknown'}`, true);
                res.json({ ok: true, name: newName });
            } catch (err) {
                sendError(res, err, 'put projects/rename');
            }
        });

        // Delete a project (its rows only, the default project and the active one cannot be deleted).
        projectsApp.delete('/api/projects/:name', secureFnc, async function (req, res) {
            if (!projectStorageApi.checkAdmin(req, res, 'delete projects')) {
                return;
            }
            const name = req.params.name;
            if (name === projectName.DEFAULT_PROJECT) {
                return res.status(400).json({ error: 'invalid_request', message: 'the default project cannot be deleted' });
            }
            try {
                const existing = await prjstorage.listProjects();
                const target = existing.find(prj => publicName(prj.name) === name);
                if (!target) {
                    return res.status(404).json({ error: 'project_not_found', message: `the project '${name}' does not exist` });
                }
                if (target.active) {
                    return res.status(400).json({ error: 'invalid_request', message: 'the active project cannot be deleted, open another project first' });
                }
                const result = await prjstorage.deleteProject(name, { backup: true });
                runtime.logger.info(`api projects: project '${name}' deleted by ${req.userId || 'unknown'} (${result.rows} rows, backup ${result.backup || 'none'})`, true);
                res.json({ ok: true, name: name, rows: result.rows, backup: result.backup });
            } catch (err) {
                sendError(res, err, 'delete projects');
            }
        });

        projectsApp.post('/api/projects/:name/open', secureFnc, async function (req, res) {
            if (!projectStorageApi.checkAdmin(req, res, 'post projects/open')) {
                return;
            }
            const name = req.params.name;
            if (!projectName.isValidProjectName(name)) {
                return res.status(400).json({ error: 'invalid_name', message: 'project name not valid' });
            }
            try {
                const existing = await prjstorage.listProjects();
                const target = existing.find(prj => publicName(prj.name) === name);
                if (!target) {
                    return res.status(404).json({ error: 'project_not_found', message: `the project '${name}' does not exist` });
                }
                if (target.active) {
                    return res.json({ ok: true, name: name, unchanged: true });
                }
                const result = await projectStorageApi.runSwitch(storageWithProject(target.name), { use: true });
                runtime.logger.info(`api projects: project '${name}' opened by ${req.userId || 'unknown'}`, true);
                res.json({ ok: true, name: name, rows: result.rows, to: result.to });
            } catch (err) {
                sendError(res, err, 'post projects/open');
            }
        });

        return projectsApp;
    }
};
