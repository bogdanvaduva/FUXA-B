/*
* Project manager: read, write, add, remove, ... and save
*/

'use strict';

const fs = require('fs');
const path = require('path');
const async = require('async');

var events = require('../events');
var utils = require('../utils');
const prjstorage = require('./prjstorage');
const DeviceType = require('../devices/device').DeviceType;

const version = '1.02';
var settings;                   // Application settings
var logger;                     // Application logger
var runtime;

var data = {};                  // Project data

/**
 * Init Project resource and update project
 * @param {*} _settings
 * @param {*} log
 */
function init(_settings, log, _runtime) {
    settings = _settings;
    logger = log;
    runtime = _runtime;

    // Init Project database
    return new Promise(function (resolve, reject) {
        prjstorage.init(settings, logger).then(result => {
            logger.info('project.prjstorage-init-successful!', true);
            if (result) {
                resolve();
            } else {
                prjstorage.setDefault().then(result => {
                    logger.info('project.prjstorage-set-default-successful!', true);
                    resolve();
                }).catch(function (err) {
                    logger.error(`project.prjstorage-set-default failed! ${err}`);
                    resolve();
                });
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage-failed-to-init! ${err}`);
            reject(err);
        });
    });
}

/**
 * Load project resource in a local data
 * Read all storaged sections and fill in local data
 */
function load() {
    return new Promise(function (resolve, reject) {
        data = { devices: {}, hmi: { views: [] }, texts: [], alarms: [], recipes: [], ar: { enabled: false, markers: [] } };
        // load general data
        prjstorage.getSection(prjstorage.TableType.GENERAL).then(grows => {
            for (var ig = 0; ig < grows.length; ig++) {
                if (grows[ig].name === ProjectDataCmdType.HmiLayout) {
                    data.hmi[grows[ig].name] = JSON.parse(grows[ig].value);
                } else if (grows[ig].name === ProjectDataCmdType.ClientAccess) {
                    // Persist under camelCase so client and getClientAccess stay in sync
                    data.clientAccess = JSON.parse(grows[ig].value);
                } else {
                    data[grows[ig].name] = JSON.parse(grows[ig].value);
                }
            }
            // load views
            prjstorage.getSection(prjstorage.TableType.VIEWS).then(vrows => {
                for (var iv = 0; iv < vrows.length; iv++) {
                    data.hmi.views.push(JSON.parse(vrows[iv].value));
                }
                // load devices
                prjstorage.getSection(prjstorage.TableType.DEVICES).then(drows => {
                    for (var id = 0; id < drows.length; id++) {
                        if (drows[id].name === 'server') {
                            data[drows[id].name] = JSON.parse(drows[id].value);
                        } else {
                            data.devices[drows[id].name] = JSON.parse(drows[id].value);
                        }
                    }
                    async.series([
                        // step 1 get texts
                        function (callback) {
                            getTexts().then(texts => {
                                data.texts = texts;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.TEXTS}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 2 get alarms
                        function (callback) {
                            getAlarms().then(alarms => {
                                data.alarms = alarms;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.ALARMS}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 3 get recipes
                        function (callback) {
                            getRecipes().then(recipes => {
                                data.recipes = recipes || [];
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.RECIPES}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 4 get notifications
                        function (callback) {
                            getNotifications().then(notifications => {
                                data.notifications = notifications;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.NOTIFICATIONS}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 5 get scripts
                        function (callback) {
                            getScripts().then(scripts => {
                                data.scripts = scripts;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.SCRIPTS}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 6 get reports
                        function (callback) {
                            getReports().then(reports => {
                                data.reports = reports;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.REPORTS}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 7 get MapsLocations
                        function (callback) {
                            getMapsLocations().then(locations => {
                                data.mapsLocations = locations;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.LOCATIONS}' ${err}`);
                                callback(err);
                            });
                        },
                        // step 8 get AR markers
                        function (callback) {
                            getArMarkers().then(markers => {
                                if (!data.ar) {
                                    data.ar = { enabled: false, markers: [] };
                                }
                                data.ar.markers = markers || [];
                                data.ar.enabled = data.ar.enabled || data.ar.markers.length > 0;
                                callback();
                            }).catch(function (err) {
                                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.ARMARKERS}' ${err}`);
                                callback(err);
                            });
                        }
                    ],
                    async function (err) {
                        if (err) {
                            reject(err);
                        } else {
                            await _mergeDefaultConfig();
                            resolve();
                        }
                    });
                }).catch(function (err) {
                    logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.DEVICES}' ${err}`);
                    reject(err);
                });
            }).catch(function (err) {
                logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.VIEWS}' ${err}`);
                reject(err);
            });
        }).catch(function (err) {
            logger.error(`project.prjstorage-failed-to-load! '${prjstorage.TableType.GENERAL}' ${err}`);
            reject(err);
        });
    });
}

/**
 * Save the value in project storage
 * First set the value in local data, then save in storage
 * With pid (another project than the active one, see isActiveProjectId) only the storage of that
 * project is written: the in-memory data are the active project's and must not change
 * @param {*} cmd
 * @param {*} data
 * @param {*} pid id of another project of the store, undefined for the active project
 */
function setProjectData(cmd, value, pid) {
    const scoped = pid !== undefined && pid !== null;
    // in-memory change of the active project; for another project there is nothing in memory
    // (a delete always removes the stored row, a set view is never a duplicate of the active views)
    const apply = scoped ? () => true : (fnc, arg) => fnc(arg);
    return new Promise(function (resolve, reject) {
        try {
            var toremove = false;
            var section = { table: '', name: '', value: value };
            if (cmd === ProjectDataCmdType.SetView) {
                section.table = prjstorage.TableType.VIEWS;
                section.name = value.id;
                if (!apply(setView, value)) {
                    logger.warn(`project.set-view skipped duplicate view name '${value.name}' with id '${value.id}'`);
                    resolve(true);
                    return;
                }
            } else if (cmd === ProjectDataCmdType.DelView) {
                section.table = prjstorage.TableType.VIEWS;
                section.name = value.id;
                apply(removeView, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.HmiLayout) {
                section.table = prjstorage.TableType.GENERAL;
                section.name = cmd;
                apply(setHmiLayout, value);
            } else if (cmd === ProjectDataCmdType.SetDevice) {
                section.table = prjstorage.TableType.DEVICES;
                section.name = value.id;
                apply(setDevice, value);
            } else if (cmd === ProjectDataCmdType.DelDevice) {
                section.table = prjstorage.TableType.DEVICES;
                section.name = value.id;
                apply(removeDevice, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.Charts) {
                section.table = prjstorage.TableType.GENERAL;
                section.name = cmd;
                apply(setCharts, value);
            } else if (cmd === ProjectDataCmdType.Languages) {
                section.table = prjstorage.TableType.GENERAL;
                section.name = cmd;
                apply(setLanguages, value);
            } else if (cmd === ProjectDataCmdType.ClientAccess) {
                section.table = prjstorage.TableType.GENERAL;
                section.name = cmd;
                apply(setClientAccess, value);
            } else if (cmd === ProjectDataCmdType.Graphs) {
                section.table = prjstorage.TableType.GENERAL;
                section.name = cmd;
                apply(setGraphs, value);
            } else if (cmd === ProjectDataCmdType.Repeaters) {
                section.table = prjstorage.TableType.GENERAL;
                section.name = cmd;
                apply(setRepeaters, value);
            } else if (cmd === ProjectDataCmdType.SetText) {
                section.table = prjstorage.TableType.TEXTS;
                section.name = value.id;
                apply(setText, value);
            } else if (cmd === ProjectDataCmdType.DelText) {
                section.table = prjstorage.TableType.TEXTS;
                section.name = value.id;
                apply(removeText, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetAlarm) {
                section.table = prjstorage.TableType.ALARMS;
                section.name = value.name;
                apply(setAlarm, value);
            } else if (cmd === ProjectDataCmdType.DelAlarm) {
                section.table = prjstorage.TableType.ALARMS;
                section.name = value.name;
                apply(removeAlarm, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetRecipe) {
                section.table = prjstorage.TableType.RECIPES;
                section.name = value.id;
                apply(setRecipe, value);
            } else if (cmd === ProjectDataCmdType.DelRecipe) {
                section.table = prjstorage.TableType.RECIPES;
                section.name = value.id;
                apply(removeRecipe, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetNotification) {
                section.table = prjstorage.TableType.NOTIFICATIONS;
                section.name = value.id;
                apply(setNotification, value);
            } else if (cmd === ProjectDataCmdType.DelNotification) {
                section.table = prjstorage.TableType.NOTIFICATIONS;
                section.name = value.id;
                apply(removeNotification, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetScript) {
                section.table = prjstorage.TableType.SCRIPTS;
                section.name = value.id;
                apply(setScript, value);
            } else if (cmd === ProjectDataCmdType.DelScript) {
                section.table = prjstorage.TableType.SCRIPTS;
                section.name = value.id;
                apply(removeScript, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetReport) {
                section.table = prjstorage.TableType.REPORTS;
                section.name = value.id;
                apply(setReport, value);
            } else if (cmd === ProjectDataCmdType.DelReport) {
                section.table = prjstorage.TableType.REPORTS;
                section.name = value.id;
                apply(removeReport, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetMapsLocation) {
                section.table = prjstorage.TableType.LOCATIONS;
                section.name = value.id;
                apply(setMapsLocation, value);
            } else if (cmd === ProjectDataCmdType.DelMapsLocation) {
                section.table = prjstorage.TableType.LOCATIONS;
                section.name = value.id;
                apply(removeMapsLocation, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else if (cmd === ProjectDataCmdType.SetArMarker) {
                section.table = prjstorage.TableType.ARMARKERS;
                section.name = value.id;
                apply(setArMarker, value);
            } else if (cmd === ProjectDataCmdType.DelArMarker) {
                section.table = prjstorage.TableType.ARMARKERS;
                section.name = value.id;
                apply(removeArMarker, value);
                toremove = true;    // the stored row goes even when it is not in memory
            } else {
                logger.error(`prjstorage.setdata failed! '${section.table}'`);
                reject('prjstorage.failed-to-setdata: Command not found!');
                return;
            }
            if (toremove) {
                prjstorage.deleteSection(section, pid).then(result => {
                    resolve(true);
                }).catch(function (err) {
                    logger.error(`prjstorage.deletedata failed! '${section.table}'`);
                    reject(err);
                });
            } else {
                prjstorage.setSection(section, pid).then(result => {
                    resolve(true);
                }).catch(function (err) {
                    logger.error(`prjstorage.setdata failed! '${section.table}'`);
                    reject(err);
                });
            }
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Set or add if not exist (check with view.id) the View in Project
 * @param {*} view
 */
function setView(view) {
    var pos = -1;
    var sameNamePos = -1;
    for (var i = 0; i < data.hmi.views.length; i++) {
        if (data.hmi.views[i].id === view.id) {
            pos = i;
        } else if (data.hmi.views[i].name === view.name) {
            sameNamePos = i;
        }
    }
    if (pos >= 0) {
        data.hmi.views[pos] = view;
    } else if (sameNamePos >= 0) {
        return false;
    } else {
        data.hmi.views.push(view);
    }
    return true;
}

/**
 * Remove the View from Project
 * @param {*} view
 */
function removeView(view) {
    var pos = -1;
    for (var i = 0; i < data.hmi.views.length; i++) {
        if (data.hmi.views[i].id === view.id) {
            data.hmi.views.splice(i, 1);
            return true;
        }
    }
    return false;
}

/**
 * Set Device to local data
 * @param {*} device
 * @param {*} merge merge with exist (tags)
 */
function setDevice(device, merge) {
    if (merge && data.devices[device.id]) {
        device.enabled = data.devices[device.id].enabled;
        data.devices[device.id] = {...data.devices[device.id], ...device};
    } else {
        data.devices[device.id] = device;
    }
}

/**
 * Remove Device from local data
 * @param {*} device
 */
function removeDevice(device) {
    delete data.devices[device.id];
    return true;
}

/**
 * Set HMI Layout to local data
 * @param {*} layout
 */
function setHmiLayout(layout) {
    data.hmi.layout = layout;
}

/**
 * Set Charts
 * @param {*} charts
 */
function setCharts(charts) {
    data.charts = charts;
}

/**
 * Set Repeaters
 * @param {*} repeaters
 */
function setRepeaters(repeaters) {
    data.repeaters = repeaters;
}

/**
 * Set Graphs
 * @param {*} graphs
 */
 function setGraphs(graphs) {
    data.graphs = graphs;
}

/**
 * Set Languages
 * @param {*} languages
 */
function setLanguages(languages) {
    data.languages = languages;
}

/**
 * Set ClientAccess
 * @param {*} clientAccess
 */
function setClientAccess(clientAccess) {
    data.clientAccess = clientAccess;
}

/**
 * Frontend Script Access allow-list (system functions callable from client scripts)
 */
function getClientAccess() {
    return data.clientAccess || data['client-access'] || { scriptSystemFunctions: [] };
}

/**
 * Set or add if not exist (check with taxt.name) the Text in Project
 * @param {*} text
 */
function setText(text) {
    if (!data.texts) {
        data.texts = [];
    }
    var pos = -1;
    for (var i = 0; i < data.texts.length; i++) {
        if (data.texts[i].id === text.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.texts[pos] = text;
    } else {
        data.texts.push(text);
    }
}

/**
 * Remove the Text from Project
 * @param {*} text
 */
function removeText(text) {
    if (data.texts) {
        for (var i = 0; i < data.texts.length; i++) {
            if (data.texts[i].id === text.id) {
                data.texts.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with alarm.name) the Alarm in Project
 * @param {*} alarm
 */
function setAlarm(alarm) {
    if (!data.alarms) {
        data.alarms = [];
    }
    var pos = -1;
    for (var i = 0; i < data.alarms.length; i++) {
        if (data.alarms[i].name === alarm.name) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.alarms[pos] = alarm;
    } else {
        data.alarms.push(alarm);
    }
}

/**
 * Remove the Alarm from Project
 * @param {*} alarm
 */
function removeAlarm(alarm) {
    if (data.alarms) {
        for (var i = 0; i < data.alarms.length; i++) {
            if (data.alarms[i].name === alarm.name) {
                data.alarms.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with recipe.id) the Recipe template in Project
 * @param {*} recipe
 */
function setRecipe(recipe) {
    if (!data.recipes) {
        data.recipes = [];
    }
    var pos = -1;
    for (var i = 0; i < data.recipes.length; i++) {
        if (data.recipes[i].id === recipe.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.recipes[pos] = recipe;
    } else {
        data.recipes.push(recipe);
    }
}

/**
 * Remove the Recipe template from Project
 * @param {*} recipe
 */
function removeRecipe(recipe) {
    if (data.recipes) {
        for (var i = 0; i < data.recipes.length; i++) {
            if (data.recipes[i].id === recipe.id) {
                data.recipes.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with notification.id) the Notification in Project
 * @param {*} notification
 */
 function setNotification(notification) {
    if (!data.notifications) {
        data.notifications = [];
    }
    var pos = -1;
    for (var i = 0; i < data.notifications.length; i++) {
        if (data.notifications[i].id === notification.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.notifications[pos] = notification;
    } else {
        data.notifications.push(notification);
    }
}

/**
 * Remove the Notification from Project
 * @param {*} notification
 */
function removeNotification(notification) {
    if (data.notifications) {
        for (var i = 0; i < data.notifications.length; i++) {
            if (data.notifications[i].id === notification.id) {
                data.notifications.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with script.id) the Script in Project
 * @param {*} script
 */
 function setScript(script) {
    if (!data.scripts) {
        data.scripts = [];
    }
    var pos = -1;
    for (var i = 0; i < data.scripts.length; i++) {
        if (data.scripts[i].id === script.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.scripts[pos] = script;
    } else {
        data.scripts.push(script);
    }
}

/**
 * Remove the Script from Project
 * @param {*} script
 */
 function removeScript(script) {
    if (data.scripts) {
        for (var i = 0; i < data.scripts.length; i++) {
            if (data.scripts[i].id === script.id) {
                data.scripts.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with report.id) the Report in Project
 * @param {*} report
 */
 function setReport(report) {
    if (!data.reports) {
        data.reports = [];
    }
    var pos = -1;
    for (var i = 0; i < data.reports.length; i++) {
        if (data.reports[i].id === report.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.reports[pos] = report;
    } else {
        data.reports.push(report);
    }
}

/**
 * Remove the Report from Project
 * @param {*} script
 */
 function removeReport(report) {
    if (data.reports) {
        for (var i = 0; i < data.reports.length; i++) {
            if (data.reports[i].id === report.id) {
                data.reports.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with location.id) the MapsLocation in Project
 * @param {*} location
 */
function setMapsLocation(location) {
    if (!data.mapsLocations) {
        data.mapsLocations = [];
    }
    var pos = -1;
    for (var i = 0; i < data.mapsLocations.length; i++) {
        if (data.mapsLocations[i].id === location.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.mapsLocations[pos] = location;
    } else {
        data.mapsLocations.push(location);
    }
}

/**
 * Remove the Maps Locations from Project
 * @param {*} location
 */
function removeMapsLocation(location) {
    if (data.mapsLocations) {
        for (var i = 0; i < data.mapsLocations.length; i++) {
            if (data.mapsLocations[i].id === location.id) {
                data.mapsLocations.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Set or add if not exist (check with marker.id) the AR marker in Project
 * @param {*} marker
 */
function setArMarker(marker) {
    if (!data.ar) {
        data.ar = { enabled: false, markers: [] };
    }
    if (!data.ar.markers) {
        data.ar.markers = [];
    }
    data.ar.enabled = true;
    var pos = -1;
    for (var i = 0; i < data.ar.markers.length; i++) {
        if (data.ar.markers[i].id === marker.id) {
            pos = i;
        }
    }
    if (pos >= 0) {
        data.ar.markers[pos] = marker;
    } else {
        data.ar.markers.push(marker);
    }
}

/**
 * Remove the AR marker from Project
 * @param {*} marker
 */
function removeArMarker(marker) {
    if (data.ar && data.ar.markers) {
        for (var i = 0; i < data.ar.markers.length; i++) {
            if (data.ar.markers[i].id === marker.id) {
                data.ar.markers.splice(i, 1);
                return true;
            }
        }
    }
    return false;
}

/**
 * Get the project data in accordance with autorization
 */
function getProject(userId, userPermission, options) {
    return new Promise(function (resolve, reject) {
        const pdata = _filterProjectPermission(userPermission, options);
        resolve(pdata);
    });
}

function getProjectView(viewId, userPermission) {
    return new Promise(function (resolve, reject) {
        const pdata = _filterProjectPermission(userPermission, { viewId: viewId });
        const view = pdata?.hmi?.views?.[0];
        if (view) {
            resolve(view);
        } else {
            resolve(null);
        }
    });
}

/**
 * Views saved for the project: the in-memory ones of the active project, else read from the storage of pid
 * @param {*} pid id of another project of the store, undefined for the active project
 */
function _getSavedViews(pid) {
    if (pid === undefined || pid === null) {
        return Promise.resolve(data.hmi?.views || []);
    }
    return prjstorage.getSection(prjstorage.TableType.VIEWS, null, pid).then(rows => rows.map(row => JSON.parse(row.value)));
}

/**
 * Set the new Project, clear all from database and add the new content
 * @param {*} prjcontent
 * @param {*} pid id of another project of the store, undefined for the active project
 */
function setProject(prjcontent, pid) {
    // Lazy responses contain view summaries, not replacement content: resolved with the views saved for the same project
    const hasLazyViews = Array.isArray(prjcontent?.hmi?.views) && prjcontent.hmi.views.some(view => view?.lazy === true);
    return (hasLazyViews ? _getSavedViews(pid) : Promise.resolve([])).then(savedViewList => new Promise(function (resolve, reject) {
        try {
            const views = prjcontent?.hmi?.views;
            if (hasLazyViews) {
                const savedViews = new Map(savedViewList.map(view => [view.id, view]));
                const fullViews = [];
                for (const view of views) {
                    if (view?.lazy !== true) {
                        fullViews.push(view);
                        continue;
                    }
                    const savedView = savedViews.get(view.id);
                    if (!savedView || savedView.lazy === true) {
                        reject({code: 'lazy_view_not_found', message: `Unable to resolve lazy view '${view.id}'.`});
                        return;
                    }
                    const fullView = Object.assign({}, savedView, view);
                    delete fullView.lazy;
                    fullViews.push(fullView);
                }
                prjcontent = Object.assign({}, prjcontent, {hmi: Object.assign({}, prjcontent.hmi, {views: fullViews})});
            }
            // Replace only THIS project's rows (the store holds every project).
            prjstorage.clearProject(pid).then(result => {
                var scs = [];
                Object.keys(prjcontent).forEach((key) => {
                    if (key === 'devices') {
                        // devices
                        var devices = prjcontent[key];
                        if (devices) {
                            Object.values(prjcontent[key]).forEach((device) => {
                                scs.push({ table: prjstorage.TableType.DEVICES, name: device.id, value: device });
                            });
                        }
                    } else if (key === 'hmi') {
                        // hmi
                        var hmi = prjcontent[key];
                        if (hmi) {
                            Object.keys(hmi).forEach((hk) => {
                                if (hk === 'views') {
                                    // views
                                    if (hmi[hk] && hmi[hk].length > 0) {
                                        for (var i = 0; i < hmi[hk].length; i++) {
                                            var view = hmi[hk][i];
                                            scs.push({ table: prjstorage.TableType.VIEWS, name: view.id, value: view });
                                        }
                                    }
                                } else {
                                    // layout
                                    scs.push({ table: prjstorage.TableType.GENERAL, name: hk, value: hmi[hk] });
                                }
                            });
                        }
                    } else if (key === 'server') {
                        // server
                        scs.push({ table: prjstorage.TableType.DEVICES, name: key, value: prjcontent[key] });
                    } else if (key === 'texts') {
                        // texts
                        var texts = prjcontent[key];
                        if (texts && texts.length) {
                            for (var i = 0; i < texts.length; i++) {
                                scs.push({ table: prjstorage.TableType.TEXTS, name: texts[i].name, value: texts[i] });
                            }
                        }
                    } else if (key === 'alarms') {
                        // alarms
                        var alarms = prjcontent[key];
                        if (alarms && alarms.length) {
                            for (var i = 0; i < alarms.length; i++) {
                                scs.push({ table: prjstorage.TableType.ALARMS, name: alarms[i].name, value: alarms[i] });
                            }
                        }
                    } else if (key === 'recipes') {
                        // recipe templates
                        var recipes = prjcontent[key];
                        if (recipes && recipes.length) {
                            for (var i = 0; i < recipes.length; i++) {
                                scs.push({ table: prjstorage.TableType.RECIPES, name: recipes[i].id, value: recipes[i] });
                            }
                        }
                    } else if (key === 'notifications') {
                        // notifications
                        var notifications = prjcontent[key];
                        if (notifications && notifications.length) {
                            for (var i = 0; i < notifications.length; i++) {
                                scs.push({ table: prjstorage.TableType.NOTIFICATIONS, name: notifications[i].id, value: notifications[i] });
                            }
                        }
                    } else if (key === 'scripts') {
                        // scripts
                        var scripts = prjcontent[key];
                        if (scripts && scripts.length) {
                            for (var i = 0; i < scripts.length; i++) {
                                scs.push({ table: prjstorage.TableType.SCRIPTS, name: scripts[i].id, value: scripts[i] });
                            }
                        }
                    } else if (key === 'reports') {
                        // reports
                        var reports = prjcontent[key];
                        if (reports && reports.length) {
                            for (var i = 0; i < reports.length; i++) {
                                scs.push({ table: prjstorage.TableType.REPORTS, name: reports[i].id, value: reports[i] });
                            }
                        }
                    } else if (key === 'mapsLocations') {
                        var locations = prjcontent[key];
                        if (locations && locations.length) {
                            for (var i = 0; i < locations.length; i++) {
                                scs.push({ table: prjstorage.TableType.LOCATIONS, name: locations[i].id, value: locations[i] });
                            }
                        }
                    } else if (key === 'ar') {
                        var arSettings = Object.assign({}, prjcontent[key]);
                        var markers = arSettings.markers || [];
                        delete arSettings.markers;
                        scs.push({ table: prjstorage.TableType.GENERAL, name: key, value: arSettings });
                        if (markers && markers.length) {
                            for (var i = 0; i < markers.length; i++) {
                                scs.push({ table: prjstorage.TableType.ARMARKERS, name: markers[i].id, value: markers[i] });
                            }
                        }
                    } else {
                        // charts, graphs, version
                        scs.push({ table: prjstorage.TableType.GENERAL, name: key, value: prjcontent[key] });
                    }
                });
                prjstorage.setSections(scs, pid).then(() => {
                    logger.info(`project.prjstorage.set-project successfull!`, true);
                    resolve(true);
                }).catch(function (err) {
                    reject(err);
                });
            }).catch(function (err) {
                logger.error(`project.prjstorage.clear failed! '${err}'`);
                reject(err);
            });
        } catch (err) {
            reject();
        }
    }));
}

/**
 * Return the chart definitions (Line charts) of the project (spec 029: PDF reports draw the current definition)
 */
function getCharts() {
    return data.charts || [];
}

/**
 * Return Repeaters data list
 */
function getRepeaters() {
    return data.repeaters || [];
}

/**
 * Return the HMI layout of the project (not filtered by permission)
 */
function getLayout() {
    return (data.hmi && data.hmi.layout) || null;
}

/**
 * Return Devices list
 */
function getDevices() {
    return data.devices;
}

/**
 * Return internal FUXA server device
 */
function getServer() {
    return data.devices['0'] || data.server || null;
}

/**
 * Return Device from name
 */
function getDevice(name) {
    return Object.values(data.devices).find(device => device.name === name);
}

/**
 * Get the device property
 */
function getDeviceProperty(query) {
    return new Promise(function (resolve, reject) {
        if (query.query === 'security') {
            prjstorage.getSection(prjstorage.TableType.DEVICESSECURITY, query.name).then(drows => {
                if (drows.length > 0) {
                    resolve(drows[0]);
                } else {
                    resolve();
                }
            }).catch(function (err) {
                logger.error(`project.prjstorage.getdevice-property failed! '${prjstorage.TableType.DEVICESSECURITY} ${err}'`);
                reject(err);
            });
        } else {
            reject();
        }
    });
}

/**
 * Get the texts
 */
function getTexts(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.TEXTS, null, pid).then(drows => {
            if (drows.length > 0) {
                var texts = [];
                for (var id = 0; id < drows.length; id++) {
                    texts.push(JSON.parse(drows[id].value));
                }
                resolve(texts);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-texts failed! '${prjstorage.TableType.TEXTS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Get the alarms
 */
function getAlarms(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.ALARMS, null, pid).then(drows => {
            if (drows.length > 0) {
                var alarms = [];
                for (var id = 0; id < drows.length; id++) {
                    alarms.push(JSON.parse(drows[id].value));
                }
                resolve(alarms);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-alarms failed! '${prjstorage.TableType.ALARMS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Get the recipe templates
 */
function getRecipes(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.RECIPES, null, pid).then(drows => {
            if (drows.length > 0) {
                var recipes = [];
                for (var id = 0; id < drows.length; id++) {
                    recipes.push(JSON.parse(drows[id].value));
                }
                resolve(recipes);
            } else {
                resolve([]);
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-recipes failed! '${prjstorage.TableType.RECIPES} ${err}'`);
            reject(err);
        });
    });
}

function getRecipe(recipeId) {
    return (data.recipes || []).find(recipe => recipe.id === recipeId) || null;
}

function getRecipesData() {
    return data.recipes || [];
}

function getRecipesSync() {
    return data.recipes || [];
}

/**
 * Get the notifications
 */
 function getNotifications(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.NOTIFICATIONS, null, pid).then(drows => {
            if (drows.length > 0) {
                var notifications = [];
                for (var id = 0; id < drows.length; id++) {
                    notifications.push(JSON.parse(drows[id].value));
                }
                resolve(notifications);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-notifications failed! '${prjstorage.TableType.NOTIFICATIONS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Get the scripts
 */
 function getScripts(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.SCRIPTS, null, pid).then(drows => {
            if (drows.length > 0) {
                var scripts = [];
                for (var id = 0; id < drows.length; id++) {
                    scripts.push(JSON.parse(drows[id].value));
                }
                resolve(scripts);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-scripts failed! '${prjstorage.TableType.SCRIPTS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Get the reports
 */
 function getReports(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.REPORTS, null, pid).then(drows => {
            if (drows.length > 0) {
                var reports = [];
                for (var id = 0; id < drows.length; id++) {
                    reports.push(JSON.parse(drows[id].value));
                }
                resolve(reports);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-reports failed! '${prjstorage.TableType.REPORTS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Get the Maps Locations
 */
function getMapsLocations(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.LOCATIONS, null, pid).then(drows => {
            if (drows.length > 0) {
                var locations = [];
                for (var id = 0; id < drows.length; id++) {
                    locations.push(JSON.parse(drows[id].value));
                }
                resolve(locations);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-mapsLocations failed! '${prjstorage.TableType.LOCATIONS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Get the AR markers
 */
function getArMarkers(pid) {
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.ARMARKERS, null, pid).then(drows => {
            if (drows.length > 0) {
                var markers = [];
                for (var id = 0; id < drows.length; id++) {
                    markers.push(JSON.parse(drows[id].value));
                }
                resolve(markers);
            } else {
                resolve();
            }
        }).catch(function (err) {
            logger.error(`project.prjstorage.get-arMarkers failed! '${prjstorage.TableType.ARMARKERS} ${err}'`);
            reject(err);
        });
    });
}

/**
 * Set the device property
 */
function setDeviceProperty(query) {
    return new Promise(function (resolve, reject) {
        if (query.query === 'security') {
            if (!query.value) {
                resolve();
                return;
            }
            prjstorage.setSection({ table: prjstorage.TableType.DEVICESSECURITY, name: query.name, value: query.value }).then(() => {
                resolve();
            }).catch(function (err) {
                logger.error(`project.prjstorage.setdevice-property failed! '${prjstorage.TableType.DEVICESSECURITY} ${err}'`);
                reject(err);
            });
        } else {
            reject();
        }
    });
}

/**
 * Return Project demo from file
 */
function getProjectDemo() {
    var demoProject = path.join(settings.appDir, 'project.demo.fuxap');
    // the file may start with a UTF-8 BOM, that JSON.parse refuses
    return JSON.parse(fs.readFileSync(demoProject, 'utf8').replace(/^﻿/, ''));
}

function _filterProjectPermission(userPermission, options = {}, source) {
    var result = JSON.parse(JSON.stringify(source || data));// = { devices: {}, hmi: { views: [] } };
    if (options.viewId && result.hmi?.views) {
        result.hmi.views = result.hmi.views.filter(view => view.id === options.viewId || view.name === options.viewId);
    }
    const projectPermission = runtime.checkPermission(userPermission, false);
    if (Array.isArray(result.recipes)) {
        result.recipes = result.recipes.filter(recipe => {
            if (!recipe || !runtime.checkPermission) {
                return !!recipe;
            }
            const recipePermission = runtime.checkPermission(userPermission, recipe, false, true);
            return recipePermission?.show !== false;
        });
    }
    if (!projectPermission.show || !projectPermission.enabled) {   // is admin or secure disabled
        // from device remove the not used (no permission)
        // delete result.devices;
        delete result.server;
        if (Array.isArray(result.scripts)) {
            // Keep only scripts authorised for the current user. For authorised
            // server-side scripts, retain just the metadata needed for event
            // bindings and execution requests; do not expose source code.
            result.scripts = result.scripts.filter(script => {
                return script && runtime.scriptsMgr.isAuthorised(script, userPermission);
            }).map(script => {
                delete script.permission;
                delete script.permissionRoles;
                if (script.mode === 'CLIENT') {
                    return script;
                }
                delete script.code;
                return script;
            });
        }
        // check navigation permission
        if (result.hmi.layout && result.hmi.layout.navigation.items) {
            for (var i = result.hmi.layout.navigation.items.length - 1; i >= 0; i--) {
                const itemPermission = runtime.checkPermission(userPermission, result.hmi.layout.navigation.items[i]);
                if (!itemPermission.enabled) {
                    result.hmi.layout.navigation.items.splice(i, 1);
                }
            }
        }
        // check header permission
        if (result.hmi.layout && result.hmi.layout.header.items) {
            for (var i = result.hmi.layout.header.items.length - 1; i >= 0; i--) {
                const itemPermission = runtime.checkPermission(userPermission, result.hmi.layout.header.items[i].property, true);
                if (!itemPermission.enabled || !itemPermission.show) {
                    result.hmi.layout.header.items.splice(i, 1);
                }
            }
        }
        // check view item permission show / enabled
        for (var i = 0; i < result.hmi.views.length; i++) {
            var view = result.hmi.views[i];
            if (result.hmi.views[i].items) {
                Object.values(result.hmi.views[i].items).forEach((item) => {
                    if (item.property) {
                        const itemPermission = runtime.checkPermission(userPermission, item.property, false, true);
                        if (!itemPermission.show) {
                            var position = view.svgcontent.indexOf(item.id);
                            if (position >= 0) {
                                position += item.id.length + 1;
                                var hidetext = ' visibility="hidden" ';
                                view.svgcontent = view.svgcontent.slice(0, position) + hidetext + view.svgcontent.slice(position);
                            }
                        } else if (!itemPermission.enabled) {
                            item.property.events = [];
                            // disable the html controls (select, input, button)
                            const indexInContent = view.svgcontent.indexOf(item.id);
                            if (indexInContent >= 0) {
                                var splitted = utils.domStringSplitter(view.svgcontent, 'foreignobject', indexInContent);
                                if (splitted.tagcontent && splitted.tagcontent.length) {
                                    var disabled = utils.domStringSetAttribute(splitted.tagcontent, ['select', 'input', 'button'], 'disabled');
                                    // disabled = utils.domStringSetOverlay(disabled, ['ngx-switch']);
                                    view.svgcontent = splitted.before + disabled + splitted.after;
                                }
                            }
                        }
                    }
                });
            }
        }
    }
    if (options.lazyViews && result.hmi?.views) {
        result.hmi.views = result.hmi.views.map(view => _toLazyView(view));
    }
    return result;
}

function _toLazyView(view) {
    return {
        id: view.id,
        name: view.name,
        type: view.type,
        profile: view.profile,
        lazy: true
    };
}

function _mergeDefaultConfig() {
    return new Promise(async function (resolve, reject) {
        try {
            if (process.env.DEVICES && typeof process.env.DEVICES === 'string') {
                try {
                    logger.info('project.merge-config: in progress!');
                    var devices = JSON.parse(process.env.DEVICES);
                    devices.forEach(device => {
                        try {
                            // check device required
                            if (!device || !device.id || !device.name || !device.type || !device.configs) {
                                logger.error(`project.merge-config: DEVICES${JSON.stringify(device)} missing property!`);
                            } else {
                                var existDevice = data.devices[device.id];
                                var deviceToAdd = new Device(device);
                                if (existDevice) {
                                    deviceToAdd.tags = existDevice.tags;
                                }
                                setDevice(deviceToAdd, true);
                                logger.info(`project.merge-config: Device ${deviceToAdd.name} added!`);
                            }
                        } catch (err) {
                            logger.error(`project.merge-config: DEVICES${JSON.stringify(device)} failed! ${err}`);
                            reject();
                        }
                    });
                } catch (err) {
                    logger.error(`project.merge-config: DEVICES failed! ${err}`);
                }
            }
            resolve();
        } catch (err) {
            logger.error(`project.merge-config: failed! ${err}`);
            reject();
        }
    });

    function Device(device, tags) {
        this.id = device.id;
        this.name = device.name;
        this.enabled = true;
        this.type = device.type;
        this.polling = 1000 || device.configs.requestIntervalMs;
        this.tags = tags || {};
        this.property = device.configs;

        var a = Object.values(DeviceType);
        if (Object.values(DeviceType).indexOf(device.type) === -1) {
            throw new Error('DeviceType unknow');
        }
    }
}

const ProjectDataCmdType = {
    SetDevice: 'set-device',
    DelDevice: 'del-device',
    SetView: 'set-view',
    DelView: 'del-view',
    HmiLayout: 'layout',
    Charts: 'charts',
    Graphs: 'graphs',
    Languages: 'languages',
    ClientAccess: 'client-access',
    Repeaters: 'repeaters',
    SetText: 'set-text',
    DelText: 'del-text',
    SetAlarm: 'set-alarm',
    DelAlarm: 'del-alarm',
    SetRecipe: 'set-recipe',
    DelRecipe: 'del-recipe',
    SetNotification: 'set-notification',
    DelNotification: 'del-notification',
    SetScript: 'set-script',
    DelScript: 'del-script',
    SetReport: 'set-report',
    DelReport: 'del-report',
    SetMapsLocation:'set-maps-location',
    DelMapsLocation: 'del-maps-location',
    SetArMarker: 'set-ar-marker',
    DelArMarker: 'del-ar-marker',
}

/**
 * Load a project's data from storage into a plain object without touching the active `data`.
 * Used by per-request project scoping (?projectId=) in the single-store model.
 */
function readProject(pid) {
    const result = { devices: {}, hmi: { views: [] }, texts: [], alarms: [], recipes: [], ar: { enabled: false, markers: [] } };
    return new Promise(function (resolve, reject) {
        prjstorage.getSection(prjstorage.TableType.GENERAL, null, pid).then(grows => {
            for (const row of grows) {
                if (row.name === ProjectDataCmdType.HmiLayout) {
                    result.hmi[row.name] = JSON.parse(row.value);
                } else if (row.name === ProjectDataCmdType.ClientAccess) {
                    result.clientAccess = JSON.parse(row.value);
                } else {
                    result[row.name] = JSON.parse(row.value);
                }
            }
            prjstorage.getSection(prjstorage.TableType.VIEWS, null, pid).then(vrows => {
                for (const row of vrows) result.hmi.views.push(JSON.parse(row.value));
                prjstorage.getSection(prjstorage.TableType.DEVICES, null, pid).then(drows => {
                    for (const row of drows) {
                        if (row.name === 'server') result[row.name] = JSON.parse(row.value);
                        else result.devices[row.name] = JSON.parse(row.value);
                    }
                    Promise.all([
                        getTexts(pid), getAlarms(pid), getRecipes(pid), getNotifications(pid),
                        getScripts(pid), getReports(pid), getMapsLocations(pid), getArMarkers(pid)
                    ]).then(([texts, alarms, recipes, notifications, scripts, reports, locations, markers]) => {
                        result.texts = texts || [];
                        result.alarms = alarms || [];
                        result.recipes = recipes || [];
                        result.notifications = notifications || [];
                        result.scripts = scripts || [];
                        result.reports = reports || [];
                        result.mapsLocations = locations || [];
                        result.ar.markers = markers || [];
                        result.ar.enabled = !!result.ar.enabled || result.ar.markers.length > 0;
                        resolve(result);
                    }).catch(reject);
                }).catch(reject);
            }).catch(reject);
        }).catch(reject);
    });
}

/**
 * Return project data for a scoped request. If pid is given (and differs from the active project),
 * read that project's data from storage; otherwise use the in-memory active project.
 */
function getProjectScoped(userId, userPermission, options, pid) {
    if (pid === undefined || pid === null) {
        return getProject(userId, userPermission, options);
    }
    return readProject(pid).then(pdata => {
        return _filterProjectPermission(userPermission, options, pdata);
    });
}

/**
 * Scope of a request (?projectId=) for the runtime: resolve undefined when pid is the active project
 * (the in-memory data and the running runtime are that project's), else pid (another project of the
 * store: storage only, the runtime must not change)
 * @param {*} pid numeric project id or undefined
 */
function resolveRuntimeScope(pid) {
    if (pid === undefined || pid === null) {
        return Promise.resolve(undefined);
    }
    const current = prjstorage.getCurrent();
    return prjstorage.getProjectId(current ? current.project : '').then(activePid => {
        return (activePid !== null && activePid !== undefined && Number(activePid) === Number(pid)) ? undefined : pid;
    });
}

/**
 * Get a single view for a scoped request (?projectId=).
 */
function getProjectViewScoped(viewId, userPermission, pid) {
    if (pid === undefined || pid === null) {
        return getProjectView(viewId, userPermission);
    }
    return readProject(pid).then(pdata => {
        const filtered = _filterProjectPermission(userPermission, { viewId: viewId }, pdata);
        return filtered?.hmi?.views?.[0] || null;
    });
}

module.exports = {
    init: init,
    load: load,
    readProject: readProject,
    getProjectViewScoped: getProjectViewScoped,
    getProjectIdByName: (name) => prjstorage.getProjectId(name),
    getProjectPermission: (name) => prjstorage.getProjectPermission(name),
    resolveRuntimeScope: resolveRuntimeScope,
    getDevices: getDevices,
    getRepeaters: getRepeaters,
    getCharts: getCharts,
    getLayout: getLayout,
    getServer: getServer,
    getDevice: getDevice,
    getAlarms: getAlarms,
    getRecipes: getRecipes,
    getRecipe: getRecipe,
    getRecipesData: getRecipesData,
    getRecipesSync: getRecipesSync,
    getNotifications: getNotifications,
    getScripts: getScripts,
    getReports: getReports,
    getClientAccess: getClientAccess,
    getArMarkers: getArMarkers,
    getDeviceProperty: getDeviceProperty,
    setDeviceProperty: setDeviceProperty,
    setProjectData: setProjectData,
    getProject: getProject,
    getProjectView: getProjectView,
    setProject: setProject,
    getProjectScoped: getProjectScoped,
    getProjectDemo: getProjectDemo,
    ProjectDataCmdType,
};
