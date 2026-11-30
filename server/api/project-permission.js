/**
 * Shared per-project access check (single-store model).
 * A project's permission is { groups: <bitmask number>, roles: <string[]> } or null
 * (everyone). Admins always pass. Groups are matched as a bitmask against the user's
 * numeric permission; roles are matched against userPermission.info.roles (OIDC/userRole).
 */

'use strict';

const authJwt = require('./jwt-helper');

function canAccessProject(userPermission, projectPermission, isAdmin) {
    if (isAdmin || authJwt.haveAdminPermission(userPermission)) {
        return true;
    }
    if (!projectPermission) {
        return true;
    }
    if (typeof projectPermission.groups === 'number' && typeof userPermission === 'number') {
        if ((projectPermission.groups & userPermission) !== 0) {
            return true;
        }
    }
    if (Array.isArray(projectPermission.roles) && userPermission && userPermission.info && Array.isArray(userPermission.info.roles)) {
        if (projectPermission.roles.some(role => userPermission.info.roles.includes(role))) {
            return true;
        }
    }
    return false;
}

module.exports = { canAccessProject: canAccessProject };
