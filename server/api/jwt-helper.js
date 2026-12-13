'use strict';

const jwt = require('jsonwebtoken');
const utils = require('../runtime/utils');

var secureEnabled = false;
// Runtime fallback secret used only when no persistent secret is configured.
var secretCode = utils.generateSecretCode();
var tokenExpiresIn = 60 * 60;   // 60 minutes
const adminGroups = [-1, 255];
// users store that signed in the users (hash of its location, see users.storeKey()): a token of another
// users store (the project storage switched to another database) is not valid, its user must sign in again
var usersStore = null;
var usersStoreChangedAt = 0;    // seconds: tokens without the claim issued before are not valid


function init(_secureEnabled, _secretCode, _tokenExpires) {
    secureEnabled = _secureEnabled;
    if (_secretCode) {
        secretCode = _secretCode;
    }
    if (_tokenExpires) {
        tokenExpiresIn = _tokenExpires;
    }
}

/**
 * Set the users store in use, return true when it replaces another one (the signed in users must sign in again)
 * @param {*} key users.storeKey()
 */
function setUsersStore(key) {
    const changed = usersStore !== null && !!key && key !== usersStore;
    if (changed) {
        usersStoreChangedAt = Math.floor(Date.now() / 1000);
    }
    if (key) {
        usersStore = key;
    }
    return changed;
}

/**
 * Claims to add to a signed token: the users store
 * @param {*} payload
 */
function withStore(payload) {
    return usersStore ? Object.assign({}, payload, { us: usersStore }) : payload;
}

/**
 * The decoded token is of the users store in use (the guest token is of every store)
 * @param {*} decoded
 */
function isOfUsersStore(decoded) {
    if (!decoded || decoded.id === 'guest') {
        return true;
    }
    if (decoded.us !== undefined) {
        return !usersStore || decoded.us === usersStore;
    }
    return !(usersStoreChangedAt && (decoded.iat || 0) < usersStoreChangedAt);
}

/**
 * Verify the token (signature, expiration, users store) and return its content, throw if not valid
 * @param {*} token
 * @param {*} options of jwt.verify
 */
function decode(token, options) {
    const decoded = jwt.verify(token, secretCode, options);
    if (!isOfUsersStore(decoded)) {
        throw new jwt.JsonWebTokenError('token of another users store');
    }
    return decoded;
}

function _verify(token, callback) {
    let decoded;
    try {
        decoded = decode(token);
    } catch (err) {
        return callback(err);
    }
    callback(null, decoded);
}

/**
 * Verify token
 * @param {*} token
 */
function verify (token) {
    return new Promise ((resolve, reject) => {
        _verify(token, (err) => {
            if (err) {
                console.error(`verify token error: ${err}`);
                reject(false);
            } else {
                resolve(true);
            }
        });
    });
}

function verifyAndDecode(token) {
    return new Promise((resolve, reject) => {
        _verify(token, (err, decoded) => {
            if (err) {
                console.error(`verify token error: ${err}`);
                reject(false);
            } else {
                resolve(decoded);
            }
        });
    });
}

/**
 * Verify WebAPI token (take from header)
 * @param {*} req
 * @param {*} res
 * @param {*} next
 */
function verifyToken (req, res, next) {
    let token = req.headers['x-access-token'];

    if (!token) {
        token = getGuestToken();
    }

    if (token) {
        _verify(token, (err, decoded) => {
            if (err) {
                req.userId = "guest";
                req.userGroups = ["guest"];
                req.isAuthenticated = false;
                return next();
            }
            req.userId = decoded.id;
            req.userGroups = decoded.groups;
            req.isAuthenticated = true;
            return next();
        });
    } else {
        // notice that no token was provided...}
        req.userId = null;
        req.userGroups = null;
        return next();
    }
}

function requireAuth (req, res, next) {
    let token = req.headers['x-access-token'];

    if (!token) {
        return res.status(401).json({ error: "unauthorized_error", message: "Authentication required!" });
    }

    _verify(token, (err, decoded) => {
        if (err) {
            return res.status(401).json({ error: "unauthorized_error", message: "Invalid token!" });
        } else {
            req.userId = decoded.id;
            req.userGroups = decoded.groups;
            next();
        }
    });
}

function getNewTokenFromRequest(req) {
    if (!req.isAuthenticated) {
        return null;
    }

    return jwt.sign(withStore({
        id: req.userId,
        groups: req.userGroups
    }), secretCode, {
        expiresIn: tokenExpiresIn
    });
}

function getGuestToken() {
    const token = jwt.sign({
            id: "guest",
            groups: ["guest"]
        },
        secretCode, {
            expiresIn: tokenExpiresIn
        });
    return token;
}

function isGuestUser(userId, userGroups) {
    if (userId === 'guest') {
        return true;
    }
    if (Array.isArray(userGroups) && userGroups.includes('guest')) {
        return true;
    }
    return false;
}

function haveAdminPermission(permission) {
    if (permission === null || permission === undefined) {
        return false;
    }
    if (adminGroups.indexOf(permission) !== -1) {
        return true;
    }
    return false;
}

function getTokenExpiresIn() {
    return tokenExpiresIn;
}

module.exports = {
    init: init,
    verify: verify,
    verifyAndDecode: verifyAndDecode,
    decode: decode,
    setUsersStore: setUsersStore,
    withStore: withStore,
    isOfUsersStore: isOfUsersStore,
    _resetUsersStore: () => { usersStore = null; usersStoreChangedAt = 0; },
    verifyToken: verifyToken,
    requireAuth: requireAuth,
    getNewTokenFromRequest: getNewTokenFromRequest,
    getGuestToken: getGuestToken,
    get secretCode() { return secretCode },
    get tokenExpiresIn() { return tokenExpiresIn },
    haveAdminPermission: haveAdminPermission,
    adminGroups: adminGroups,
    isGuestUser: isGuestUser
};
