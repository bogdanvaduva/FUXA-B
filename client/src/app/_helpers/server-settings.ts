/**
 * Server, Availability and Single sign-on tabs of the Settings dialog (docs/specs/023-server-settings-editor,
 * design §5): the form, its mapping to and from GET / POST /api/server-settings, and the checks before sending.
 * The ranges are those of server/runtime/server-settings.js (RANGES): change both together
 * (client/test/server-settings.test.cjs compares them).
 */

export const SERVER_RANGES: Record<string, [number, number]> = {
    heartbeatIntervalSec: [1, 20],
    apiRateLimitWindowMs: [1000, 86400000],
    apiRateLimitMax: [10, 1000000],
    authRateLimitWindowMs: [1000, 86400000],
    authRateLimitMax: [5, 100000],
    daqTokenizer: [0, 8760],
    webcamSnapShotsRetain: [1, 3650],
    reportMaxRows: [100, 1000000],
    reportTimeoutSec: [1, 300],
    'plugins.installTimeout': [10, 3600],
    'ha.leaseSeconds': [3, 300],
    'oidc.clockTolerance': [0, 300]
};

export const LOG_API_LEVELS = ['dev', 'combined', 'common', 'short', 'tiny', 'none'];
export const OIDC_TOKEN_METHODS = ['client_secret_basic', 'client_secret_post'];

export type ServerSettingsGroup = 'server' | 'availability' | 'sso';

/** the keys sent by each tab (server GROUPS) */
export const SERVER_GROUPS: Record<ServerSettingsGroup, string[]> = {
    server: ['logApiLevel', 'heartbeatIntervalSec', 'allowedOrigins', 'apiRateLimitWindowMs', 'apiRateLimitMax',
        'authRateLimitWindowMs', 'authRateLimitMax', 'daqEnabled', 'daqTokenizer', 'deviceStaleReadWatchdog',
        'webcamSnapShotsCleanup', 'webcamSnapShotsRetain', 'plugins', 'nodeRedUnsafeModules', 'reportMaxRows', 'reportTimeoutSec'],
    availability: ['ha', 'runtimeProjects'],
    sso: ['oidc']
};

export interface ServerFieldError {
    field: string;
    message: string;
}

export interface OidcForm {
    enabled: boolean;
    displayName: string;
    issuer: string;
    clientId: string;
    clientSecret: string;
    clearClientSecret: boolean;
    clientSecretSet: boolean;
    redirectUri: string;
    scope: string;
    usernameClaim: string;
    fullnameClaim: string;
    groupsClaim: string;
    groupsMapping: string;
    autoProvisionUsers: boolean;
    defaultRole: string;
    linkExistingUsers: boolean;
    syncGroupsOnLogin: boolean;
    tokenEndpointAuthMethod: string;
    clockTolerance: number | string;
    postLoginRedirect: string;
}

export interface ServerSettingsForm {
    logApiLevel: string;
    heartbeatIntervalSec: number | string;
    allowedOrigins: string;
    apiRateLimitWindowMs: number | string;
    apiRateLimitMax: number | string;
    authRateLimitWindowMs: number | string;
    authRateLimitMax: number | string;
    daqEnabled: boolean;
    daqTokenizer: number | string;
    deviceStaleReadWatchdog: boolean;
    webcamSnapShotsCleanup: boolean;
    webcamSnapShotsRetain: number | string;
    pluginsAutoInstall: boolean;
    pluginsInstallTimeout: number | string;
    pluginsRegistry: string;
    pluginsOfflineDir: string;
    nodeRedUnsafeModules: boolean;
    reportMaxRows: number | string;
    reportTimeoutSec: number | string;
    haEnabled: boolean;
    haNode: string;
    haLeaseSeconds: number | string;
    runtimeProjects: string[];
    oidc: OidcForm;
}

/** form field → settings path, for the numbers of each tab */
export const SERVER_NUMBER_FIELDS: Record<ServerSettingsGroup, Record<string, string>> = {
    server: {
        heartbeatIntervalSec: 'heartbeatIntervalSec',
        apiRateLimitWindowMs: 'apiRateLimitWindowMs',
        apiRateLimitMax: 'apiRateLimitMax',
        authRateLimitWindowMs: 'authRateLimitWindowMs',
        authRateLimitMax: 'authRateLimitMax',
        daqTokenizer: 'daqTokenizer',
        webcamSnapShotsRetain: 'webcamSnapShotsRetain',
        pluginsInstallTimeout: 'plugins.installTimeout',
        reportMaxRows: 'reportMaxRows',
        reportTimeoutSec: 'reportTimeoutSec'
    },
    availability: { haLeaseSeconds: 'ha.leaseSeconds' },
    sso: {}
};

const ORIGIN = /^(\*|https?:\/\/[A-Za-z0-9.*\-[\]:]+)$/;

function text(value: any, fallback = ''): string {
    return value === undefined || value === null ? fallback : String(value);
}

function bool(value: any, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

/** the non-empty trimmed lines (or comma-separated items) of a text */
export function parseLines(value: string): string[] {
    return text(value).split(/[\r\n,]+/).map(item => item.trim()).filter(item => item.length > 0);
}

/** "IdP group = bSCADA group" lines → mapping; the last '=' separates (IdP names can contain '=') */
export function parseMapping(value: string): { mapping: Record<string, string | number>, errors: string[] } {
    const mapping: Record<string, string | number> = {};
    const errors: string[] = [];
    text(value).split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0).forEach(line => {
        const at = line.lastIndexOf('=');
        const name = at > 0 ? line.slice(0, at).trim() : '';
        const group = at > 0 ? line.slice(at + 1).trim() : '';
        if (!name || !group) {
            errors.push(line);
            return;
        }
        mapping[name] = /^-?\d+$/.test(group) ? Number(group) : group;
    });
    return { mapping, errors };
}

/** mapping → "IdP group = bSCADA group" lines */
export function mappingText(mapping: any): string {
    if (!mapping || typeof mapping !== 'object') {
        return '';
    }
    return Object.keys(mapping).map(name => `${name} = ${mapping[name]}`).join('\n');
}

/** the form of the settings of the next start (GET / POST answer `settings`) */
export function toServerForm(settings: any): ServerSettingsForm {
    const s = settings || {};
    const plugins = s.plugins || {};
    const ha = s.ha || {};
    const o = s.oidc || {};
    return {
        logApiLevel: LOG_API_LEVELS.includes(s.logApiLevel) ? s.logApiLevel : 'tiny',
        heartbeatIntervalSec: s.heartbeatIntervalSec ?? 10,
        allowedOrigins: Array.isArray(s.allowedOrigins) ? s.allowedOrigins.join('\n') : '*',
        apiRateLimitWindowMs: s.apiRateLimitWindowMs ?? 300000,
        apiRateLimitMax: s.apiRateLimitMax ?? 1000,
        authRateLimitWindowMs: s.authRateLimitWindowMs ?? 300000,
        authRateLimitMax: s.authRateLimitMax ?? 100,
        daqEnabled: bool(s.daqEnabled, true),
        daqTokenizer: s.daqTokenizer ?? 24,
        deviceStaleReadWatchdog: bool(s.deviceStaleReadWatchdog, false),
        webcamSnapShotsCleanup: bool(s.webcamSnapShotsCleanup, false),
        webcamSnapShotsRetain: s.webcamSnapShotsRetain ?? 7,
        pluginsAutoInstall: bool(plugins.autoInstall, true),
        pluginsInstallTimeout: plugins.installTimeout ?? 300,
        pluginsRegistry: text(plugins.registry),
        pluginsOfflineDir: text(plugins.offlineDir),
        nodeRedUnsafeModules: bool(s.nodeRedUnsafeModules, false),
        reportMaxRows: s.reportMaxRows ?? 10000,
        reportTimeoutSec: s.reportTimeoutSec ?? 15,
        haEnabled: bool(ha.enabled, false),
        haNode: text(ha.node),
        haLeaseSeconds: ha.leaseSeconds ?? 15,
        runtimeProjects: Array.isArray(s.runtimeProjects) ? s.runtimeProjects.map((name: any) => String(name)) : [],
        oidc: {
            enabled: bool(o.enabled, false),
            displayName: text(o.displayName, 'SSO'),
            issuer: text(o.issuer),
            clientId: text(o.clientId),
            clientSecret: '',
            clearClientSecret: false,
            clientSecretSet: !!o.clientSecretSet,
            redirectUri: text(o.redirectUri),
            scope: text(o.scope, 'openid profile email'),
            usernameClaim: text(o.usernameClaim, 'preferred_username'),
            fullnameClaim: text(o.fullnameClaim, 'name'),
            groupsClaim: text(o.groupsClaim),
            groupsMapping: mappingText(o.groupsMapping),
            autoProvisionUsers: bool(o.autoProvisionUsers, true),
            defaultRole: text(o.defaultRole, 'operator'),
            linkExistingUsers: bool(o.linkExistingUsers, false),
            syncGroupsOnLogin: bool(o.syncGroupsOnLogin, false),
            tokenEndpointAuthMethod: OIDC_TOKEN_METHODS.includes(o.tokenEndpointAuthMethod) ? o.tokenEndpointAuthMethod : 'client_secret_basic',
            clockTolerance: o.clockTolerance ?? 60,
            postLoginRedirect: text(o.postLoginRedirect, '/')
        }
    };
}

function num(value: number | string): number | string {
    const trimmed = typeof value === 'string' ? value.trim() : value;
    return typeof trimmed === 'string' && /^-?\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

/** the POST body of a tab: only its keys */
export function toServerBody(form: ServerSettingsForm, group: ServerSettingsGroup): any {
    if (group === 'server') {
        return {
            logApiLevel: form.logApiLevel,
            heartbeatIntervalSec: num(form.heartbeatIntervalSec),
            allowedOrigins: parseLines(form.allowedOrigins),
            apiRateLimitWindowMs: num(form.apiRateLimitWindowMs),
            apiRateLimitMax: num(form.apiRateLimitMax),
            authRateLimitWindowMs: num(form.authRateLimitWindowMs),
            authRateLimitMax: num(form.authRateLimitMax),
            daqEnabled: !!form.daqEnabled,
            daqTokenizer: num(form.daqTokenizer),
            deviceStaleReadWatchdog: !!form.deviceStaleReadWatchdog,
            webcamSnapShotsCleanup: !!form.webcamSnapShotsCleanup,
            webcamSnapShotsRetain: num(form.webcamSnapShotsRetain),
            plugins: {
                autoInstall: !!form.pluginsAutoInstall,
                installTimeout: num(form.pluginsInstallTimeout),
                registry: text(form.pluginsRegistry).trim(),
                offlineDir: text(form.pluginsOfflineDir).trim()
            },
            nodeRedUnsafeModules: !!form.nodeRedUnsafeModules,
            reportMaxRows: num(form.reportMaxRows),
            reportTimeoutSec: num(form.reportTimeoutSec)
        };
    }
    if (group === 'availability') {
        return {
            ha: { enabled: !!form.haEnabled, node: text(form.haNode).trim(), leaseSeconds: num(form.haLeaseSeconds) },
            runtimeProjects: (form.runtimeProjects || []).map(name => String(name).trim()).filter(name => name.length > 0)
        };
    }
    const o = form.oidc;
    const oidc: any = {
        enabled: !!o.enabled,
        displayName: text(o.displayName).trim(),
        issuer: text(o.issuer).trim(),
        clientId: text(o.clientId).trim(),
        redirectUri: text(o.redirectUri).trim(),
        scope: text(o.scope).trim(),
        usernameClaim: text(o.usernameClaim).trim(),
        fullnameClaim: text(o.fullnameClaim).trim(),
        groupsClaim: text(o.groupsClaim).trim(),
        groupsMapping: parseMapping(o.groupsMapping).mapping,
        autoProvisionUsers: !!o.autoProvisionUsers,
        defaultRole: /^-?\d+$/.test(text(o.defaultRole).trim()) ? Number(text(o.defaultRole).trim()) : text(o.defaultRole).trim(),
        linkExistingUsers: !!o.linkExistingUsers,
        syncGroupsOnLogin: !!o.syncGroupsOnLogin,
        tokenEndpointAuthMethod: o.tokenEndpointAuthMethod,
        clockTolerance: num(o.clockTolerance),
        postLoginRedirect: text(o.postLoginRedirect).trim()
    };
    if (o.clearClientSecret) {
        oidc.clearClientSecret = true;
    } else if (o.clientSecret) {
        oidc.clientSecret = o.clientSecret;
    }
    return { oidc };
}

/** the checks of a tab before sending (the server checks everything again) */
export function checkServerForm(form: ServerSettingsForm, group: ServerSettingsGroup): ServerFieldError[] {
    const errors: ServerFieldError[] = [];
    const error = (field: string, message: string) => errors.push({ field, message });
    const numbers = SERVER_NUMBER_FIELDS[group];
    Object.keys(numbers).forEach(key => {
        const path = numbers[key];
        const [min, max] = SERVER_RANGES[path];
        const value = num((form as any)[key]);
        if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
            error(path, `must be a whole number from ${min} to ${max}`);
        }
    });
    if (group === 'server') {
        parseLines(form.allowedOrigins).forEach(origin => {
            if (origin.length > 200 || !ORIGIN.test(origin)) {
                error('allowedOrigins', `'${origin.slice(0, 60)}' is not an origin (* or http(s)://host[:port])`);
            }
        });
        const registry = text(form.pluginsRegistry).trim();
        if (registry && !/^https?:\/\/\S+$/i.test(registry)) {
            error('plugins.registry', 'must be empty or an http(s):// URL');
        }
    }
    if (group === 'sso') {
        const o = form.oidc;
        if (o.clockTolerance !== undefined) {
            const [min, max] = SERVER_RANGES['oidc.clockTolerance'];
            const value = num(o.clockTolerance);
            if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
                error('oidc.clockTolerance', `must be a whole number from ${min} to ${max}`);
            }
        }
        parseMapping(o.groupsMapping).errors.forEach(line => error('oidc.groupsMapping', `'${line.slice(0, 60)}' is not "IdP group = bSCADA group"`));
        if (o.enabled) {
            if (!text(o.issuer).trim()) {
                error('oidc.issuer', 'is required');
            }
            if (!text(o.clientId).trim()) {
                error('oidc.clientId', 'is required');
            }
            if (!text(o.redirectUri).trim()) {
                error('oidc.redirectUri', 'is required');
            }
            if (o.clearClientSecret || (!o.clientSecret && !o.clientSecretSet)) {
                error('oidc.clientSecret', 'is required');
            }
        }
    }
    return errors;
}

/** the changes waiting for a restart that belong to a tab */
export function groupChanges(changes: string[], group: ServerSettingsGroup): string[] {
    const keys = SERVER_GROUPS[group];
    return (changes || []).filter(path => keys.includes(path.split('.')[0]));
}
