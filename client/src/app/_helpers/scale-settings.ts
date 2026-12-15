/**
 * Scaling settings tab of the Settings dialog (docs/specs/022-scaling-settings-editor, design §5):
 * the form, its mapping to and from GET / POST /api/scale/settings, and the checks before sending.
 * The ranges are those of server/runtime/scale/settings.js (RANGES): change both together
 * (client/test/scale-settings.test.cjs compares them).
 */

export const SCALE_RANGES: Record<string, [number, number]> = {
    'scale.heartbeatMs': [250, 60000],
    'scale.commandTimeoutMs': [100, 120000],
    'scale.shardLeaseSeconds': [3, 600],
    'scale.rebalanceMinIntervalSec': [0, 86400],
    'scale.streamMaxLen.values': [1000, 10000000],
    'scale.streamMaxLen.events': [1000, 10000000],
    'scale.streamMaxLen.commands': [1000, 10000000],
    'liveValues.windowMs': [0, 5000],
    'daqQueue.maxSamples': [1000, 10000000],
    'daqQueue.flushMs': [50, 60000],
    'daqQueue.batchSize': [1, 100000]
};

export const SCALE_ROLES = ['both', 'front', 'worker'];

export interface ScaleFieldError {
    field: string;
    message: string;
}

export interface ScaleSettingsForm {
    enabled: boolean;
    role: string;
    node: string;
    redisMode: 'url' | 'sentinel';
    url: string;
    sentinels: string;
    name: string;
    password: string;
    clearPassword: boolean;
    passwordSet: boolean;
    sentinelPassword: string;
    clearSentinelPassword: boolean;
    sentinelPasswordSet: boolean;
    tls: boolean;
    tlsOptions: boolean;
    prefix: string;
    heartbeatMs: number | string;
    commandTimeoutMs: number | string;
    shardLeaseSeconds: number | string;
    rebalanceMinIntervalSec: number | string;
    streamValues: number | string;
    streamEvents: number | string;
    streamCommands: number | string;
    windowMs: number | string;
    maxSamples: number | string;
    flushMs: number | string;
    batchSize: number | string;
}

/** form field → settings path, for the numbers */
export const SCALE_NUMBER_FIELDS: Record<string, string> = {
    heartbeatMs: 'scale.heartbeatMs',
    commandTimeoutMs: 'scale.commandTimeoutMs',
    shardLeaseSeconds: 'scale.shardLeaseSeconds',
    rebalanceMinIntervalSec: 'scale.rebalanceMinIntervalSec',
    streamValues: 'scale.streamMaxLen.values',
    streamEvents: 'scale.streamMaxLen.events',
    streamCommands: 'scale.streamMaxLen.commands',
    windowMs: 'liveValues.windowMs',
    maxSamples: 'daqQueue.maxSamples',
    flushMs: 'daqQueue.flushMs',
    batchSize: 'daqQueue.batchSize'
};

function _value(value: any, fallback: any) {
    return value === undefined || value === null ? fallback : value;
}

/**
 * The form of the settings answered by GET /api/scale/settings (settings part)
 */
export function toScaleForm(settings: any): ScaleSettingsForm {
    const scale = settings?.scale || {};
    const redis = scale.redis || {};
    const lengths = scale.streamMaxLen || {};
    const live = settings?.liveValues || {};
    const queue = settings?.daqQueue || {};
    const sentinels = Array.isArray(redis.sentinels) ? redis.sentinels : [];
    return {
        enabled: !!scale.enabled,
        role: SCALE_ROLES.includes(scale.role) ? scale.role : 'both',
        node: scale.node || '',
        redisMode: sentinels.length ? 'sentinel' : 'url',
        url: redis.url || (sentinels.length ? '' : 'redis://127.0.0.1:6379'),
        sentinels: sentinels.map((s: any) => `${s.host}:${s.port}`).join(', '),
        name: redis.name || 'mymaster',
        password: '',
        clearPassword: false,
        passwordSet: !!redis.passwordSet,
        sentinelPassword: '',
        clearSentinelPassword: false,
        sentinelPasswordSet: !!redis.sentinelPasswordSet,
        tls: !!redis.tls,
        tlsOptions: !!redis.tlsOptions,
        prefix: redis.prefix || 'fuxa',
        heartbeatMs: _value(scale.heartbeatMs, 2000),
        commandTimeoutMs: _value(scale.commandTimeoutMs, 5000),
        shardLeaseSeconds: _value(scale.shardLeaseSeconds, 15),
        rebalanceMinIntervalSec: _value(scale.rebalanceMinIntervalSec, 60),
        streamValues: _value(lengths.values, 100000),
        streamEvents: _value(lengths.events, 10000),
        streamCommands: _value(lengths.commands, 10000),
        windowMs: _value(live.windowMs, 100),
        maxSamples: _value(queue.maxSamples, 100000),
        flushMs: _value(queue.flushMs, 500),
        batchSize: _value(queue.batchSize, 5000)
    };
}

/**
 * Sentinels written as "host:port, host:port" (commas, spaces or new lines between them)
 */
export function parseSentinels(text: string): { list: { host: string, port: number }[], errors: string[] } {
    const list = [];
    const errors = [];
    String(text || '').split(/[\s,;]+/).filter(item => item).forEach(item => {
        const index = item.lastIndexOf(':');
        const host = index > 0 ? item.slice(0, index) : '';
        const port = index > 0 ? Number(item.slice(index + 1)) : NaN;
        if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
            errors.push(item);
        } else {
            list.push({ host, port });
        }
    });
    return { list, errors };
}

function _number(value: any): number {
    return typeof value === 'string' && value.trim() !== '' ? Number(value) : (typeof value === 'number' ? value : NaN);
}

/**
 * scale.redis of the form, as POST /api/scale/settings and /api/scale/test-redis take it:
 * the passwords only when typed or cleared
 */
export function toRedisBody(form: ScaleSettingsForm): any {
    const sentinel = form.redisMode === 'sentinel';
    const redis: any = {
        url: sentinel ? '' : String(form.url || '').trim(),
        sentinels: sentinel ? parseSentinels(form.sentinels).list : null,
        name: String(form.name || '').trim() || 'mymaster',
        tls: !!form.tls,
        prefix: String(form.prefix || '').trim()
    };
    if (form.password) {
        redis.password = form.password;
    } else if (form.clearPassword) {
        redis.clearPassword = true;
    }
    if (sentinel && form.sentinelPassword) {
        redis.sentinelPassword = form.sentinelPassword;
    } else if (form.clearSentinelPassword) {
        redis.clearSentinelPassword = true;
    }
    return redis;
}

/**
 * The body of POST /api/scale/settings
 */
export function toScaleBody(form: ScaleSettingsForm): any {
    return {
        scale: {
            enabled: !!form.enabled,
            role: form.role,
            node: String(form.node || '').trim(),
            redis: toRedisBody(form),
            heartbeatMs: _number(form.heartbeatMs),
            commandTimeoutMs: _number(form.commandTimeoutMs),
            shardLeaseSeconds: _number(form.shardLeaseSeconds),
            rebalanceMinIntervalSec: _number(form.rebalanceMinIntervalSec),
            streamMaxLen: { values: _number(form.streamValues), events: _number(form.streamEvents), commands: _number(form.streamCommands) }
        },
        liveValues: { windowMs: _number(form.windowMs) },
        daqQueue: { maxSamples: _number(form.maxSamples), flushMs: _number(form.flushMs), batchSize: _number(form.batchSize) }
    };
}

/**
 * The checks of the server (runtime/scale/settings.js validate) before sending, with the same field paths
 */
export function checkScaleForm(form: ScaleSettingsForm, redisOnly = false): ScaleFieldError[] {
    const errors: ScaleFieldError[] = [];
    const sentinel = form.redisMode === 'sentinel';
    if (!sentinel) {
        const url = String(form.url || '').trim();
        if (!/^rediss?:\/\/[^\s/]+/i.test(url)) {
            errors.push({ field: 'scale.redis.url', message: 'must be redis://host:port or rediss://host:port' });
        } else if (/^rediss?:\/\/[^:@/]*:[^@/]*@/i.test(url)) {
            errors.push({ field: 'scale.redis.url', message: 'must not contain a password: use the password field' });
        }
    } else {
        const parsed = parseSentinels(form.sentinels);
        if (parsed.errors.length || !parsed.list.length || parsed.list.length > 16) {
            errors.push({ field: 'scale.redis.sentinels', message: 'must be 1 to 16 entries host:port' + (parsed.errors.length ? ` (${parsed.errors.join(', ')})` : '') });
        }
        if (!String(form.name || '').trim()) {
            errors.push({ field: 'scale.redis.name', message: 'must be the name of the Sentinel master' });
        }
    }
    if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(String(form.prefix || '').trim())) {
        errors.push({ field: 'scale.redis.prefix', message: 'must be 1 to 64 letters, digits or _ . : -' });
    }
    if (redisOnly) {
        return errors;
    }
    if (String(form.node || '').length > 128) {
        errors.push({ field: 'scale.node', message: 'must be a name of at most 128 characters' });
    }
    Object.keys(SCALE_NUMBER_FIELDS).forEach(key => {
        const path = SCALE_NUMBER_FIELDS[key];
        const [min, max] = SCALE_RANGES[path];
        const number = _number((form as any)[key]);
        if (!Number.isInteger(number) || number < min || number > max) {
            errors.push({ field: path, message: `must be a whole number from ${min} to ${max}` });
        }
    });
    const lease = _number(form.shardLeaseSeconds);
    const heartbeat = _number(form.heartbeatMs);
    if (Number.isInteger(lease) && Number.isInteger(heartbeat) && !errors.some(e => e.field === 'scale.shardLeaseSeconds')
        && lease * 1000 < 2000 + 2 * heartbeat) {
        errors.push({ field: 'scale.shardLeaseSeconds', message: `must be at least ${Math.ceil((2000 + 2 * heartbeat) / 1000)} s (2 s + two heartbeats)` });
    }
    return errors;
}
