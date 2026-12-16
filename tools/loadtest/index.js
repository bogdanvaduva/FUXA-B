#!/usr/bin/env node
/**
 * bSCADA load test (docs/specs/021-horizontal-scaling, design §2.6, ADR-005).
 *
 * Plays simulated gateways (the gateway protocol of server/runtime/gateway/protocol.js) and simulated
 * views (socket.io clients) against a running bSCADA, and measures the delay from the gateway to the
 * view on one clock (every value carries its send time). Reads the server health every 10 s.
 *
 *   cd server && npm run loadtest -- --url http://127.0.0.1:1881 --tags 30000 --devices 60 --rate 0.1 \
 *       --views 50 --subscribe 1000 --duration 600 [--key <api key>] [--user admin --password ...] \
 *       [--setup --replace-project] [--gateways 4] [--writes 10] [--profile stage1|scaled] [--out <dir>]
 *
 * --setup --replace-project uploads the generated test project as the OPEN project of the server
 * (it replaces it). Without --setup the project must already be loaded (--emit-project <file> writes it).
 *
 * Exit code: 0 pass, 1 fail, 2 invalid run (the generator itself was overloaded), 3 error.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { monitorEventLoopDelay } = require('perf_hooks');

const serverDir = path.resolve(__dirname, '../../server');
const serverRequire = createRequire(path.join(serverDir, 'package.json'));

// a run is valid only if the generator sent at least this share of the target changes while measuring
const MIN_LOAD_PERCENT = 90;
// a health request that takes longer counts as missed (a stalled server)
const HEALTH_TIMEOUT_MS = 5000;

const PROFILES = {
    // PRD 021 section 6
    stage1: { delayP95: 1000, delayP99: 2000, eventLoopP99: 200 },
    scaled: { delayP95: 1000, delayP99: 2000, eventLoopP99: 200 }
};

const DEFAULTS = {
    url: 'http://127.0.0.1:1881', basePath: '', key: '', user: '', password: '', token: '',
    tags: 1000, devices: 10, gateways: 1, rate: 0.1, views: 5, subscribe: 100, writes: 0,
    duration: 60, warmup: 10, tickMs: 100, profile: 'stage1', out: '', setup: false, replaceProject: false,
    emitProject: '', alarmsPer: 1000, gatewayPrefix: 'lt', part: 0, parts: 1, seed: 1
};

function parseArgs(argv) {
    const options = Object.assign({}, DEFAULTS);
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (!arg.startsWith('--')) {
            continue;
        }
        const key = arg.slice(2).replace(/-([a-z])/g, (m, c) => c.toUpperCase());
        if (!(key in DEFAULTS)) {
            throw new Error(`unknown option ${arg}`);
        }
        if (typeof DEFAULTS[key] === 'boolean') {
            options[key] = true;
        } else {
            const value = argv[++i];
            if (value === undefined) {
                throw new Error(`missing value for ${arg}`);
            }
            options[key] = typeof DEFAULTS[key] === 'number' ? Number(value) : value;
        }
    }
    if (!PROFILES[options.profile]) {
        throw new Error(`unknown profile ${options.profile}`);
    }
    options.url = options.url.replace(/\/+$/, '');
    options.basePath = options.basePath ? '/' + options.basePath.replace(/^\/+|\/+$/g, '') : '';
    return options;
}

// deterministic random (mulberry32) so two runs use the same tags and subscriptions
function random(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * The test project: `devices` gateway devices spread over `gateways` gateways, `tags` Number tags with
 * DAQ on change, one high-high alarm per `alarmsPer` tags (active for about 1 % of the values)
 */
function buildProject(options) {
    const devices = {};
    const alarms = [];
    const layout = [];                  // [{ gateway, deviceId, tagIds }]
    const perDevice = Math.ceil(options.tags / options.devices);
    let made = 0;
    for (let d = 0; d < options.devices && made < options.tags; d++) {
        const deviceId = `lt-dev-${d}`;
        const gateway = `${options.gatewayPrefix}-${d % options.gateways}`;
        const tags = {};
        const tagIds = [];
        for (let t = 0; t < perDevice && made < options.tags; t++, made++) {
            const tagId = `lt-${d}-${t}`;
            tags[tagId] = {
                id: tagId, name: `T${d}_${t}`, type: 'number', address: String(t), memaddress: '400000',
                daq: { enabled: true, changed: true, interval: 3600, restored: false }
            };
            tagIds.push(tagId);
            if (options.alarmsPer > 0 && made % options.alarmsPer === 0) {
                alarms.push({
                    name: `lt-alarm-${made}`, property: { variableId: tagId },
                    highhigh: { enabled: true, min: 99, max: 100, timedelay: 0, checkdelay: 1, ackmode: 'float', text: `alarm ${tagId}`, group: 'loadtest' },
                    high: { enabled: false }, low: { enabled: false }, info: { enabled: false }
                });
            }
        }
        devices[deviceId] = {
            id: deviceId, name: `LT device ${d}`, type: 'ModbusTCP', enabled: true, gateway: gateway,
            property: { address: '127.0.0.1', port: 502, slaveid: 1 }, polling: 1000, tags: tags
        };
        layout.push({ gateway, deviceId, tagIds });
    }
    const project = {
        version: '1.01', name: `loadtest-${options.tags}`,
        server: { id: '0', name: 'FUXA Server', type: 'FuxaServer', property: {} },
        devices: devices, hmi: { views: [], layout: {} }, alarms: alarms, charts: [], graphs: [], texts: [],
        notifications: [], scripts: [], reports: []
    };
    return { project, layout };
}

/**
 * Delay histogram over the whole measured period (not a sliding window): buckets 5 % wide, so a
 * percentile is within 5 % of the exact value (never above the largest sample)
 */
function Histogram() {
    const STEP = Math.log(1.05);
    let buckets = new Map();
    let count = 0;
    let max = 0;
    const indexOf = (ms) => (ms <= 0 ? 0 : Math.ceil(Math.log(ms + 1) / STEP));
    const upperOf = (index) => Math.round(Math.exp(index * STEP) - 1);
    this.record = (ms) => {
        const index = indexOf(ms);
        buckets.set(index, (buckets.get(index) || 0) + 1);
        count++;
        max = Math.max(max, ms);
    };
    this.percentile = (p) => {
        if (!count) {
            return 0;
        }
        const rank = Math.ceil(count * p / 100);
        let seen = 0;
        for (const index of Array.from(buckets.keys()).sort((a, b) => a - b)) {
            seen += buckets.get(index);
            if (seen >= rank) {
                return Math.min(upperOf(index), max);
            }
        }
        return max;
    };
    this.reset = () => { buckets = new Map(); count = 0; max = 0; };
    this.snapshot = () => ({ max, p50: this.percentile(50), p95: this.percentile(95), p99: this.percentile(99), count, total: count });
}

function loadSocketIoClient() {
    const context = { WebSocket: serverRequire('ws'), setTimeout, clearTimeout, setInterval, clearInterval, console };
    const source = path.join(path.dirname(serverRequire.resolve('socket.io')), '../client-dist/socket.io.js');
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    return context.io;
}

async function api(options, method, route, body, timeoutMs = 120000) {
    const headers = { 'content-type': 'application/json' };
    if (options.key) {
        headers['x-api-key'] = options.key;
    } else if (options.token) {
        headers['x-access-token'] = options.token;
    }
    const res = await fetch(`${options.url}${options.basePath}${route}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await res.text();
    if (!res.ok) {
        throw new Error(`${method} ${route}: ${res.status} ${text.slice(0, 200)}`);
    }
    try {
        return text ? JSON.parse(text) : null;
    } catch (err) {
        return text;
    }
}

async function signIn(options) {
    if (!options.user) {
        return '';
    }
    const res = await fetch(`${options.url}${options.basePath}/api/signin`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: options.user, password: options.password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.data || !data.data.token) {
        throw new Error(`sign in failed: ${res.status}`);
    }
    return data.data.token;
}

/**
 * One simulated gateway: sends a snapshot after the config, then the changes of each tick
 */
function SimGateway(options, id, devices, rnd, stats) {
    const WebSocket = serverRequire('ws');
    const ws = new WebSocket(`${options.url.replace(/^http/, 'ws')}${options.basePath}/gateway`, {
        headers: Object.assign({ 'x-gateway-id': id, 'x-gateway-version': 'loadtest' }, options.key ? { 'x-api-key': options.key } : {})
    });
    let projectId = null;
    let ready = false;
    const tags = [];
    devices.forEach(dev => dev.tagIds.forEach(tagId => tags.push({ deviceId: dev.deviceId, tagId })));
    this.id = id;
    this.ready = () => ready;
    this.opened = new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
        ws.once('close', (code, reason) => reject(new Error(`gateway ${id} closed ${code} ${reason}`)));
    });
    this.configured = new Promise((resolve) => {
        ws.on('message', (data) => {
            let message;
            try {
                message = JSON.parse(data.toString());
            } catch (err) {
                return;
            }
            if (message.t === 'config') {
                const prj = (message.projects || []).find(p => p.devices && p.devices.some(d => devices.some(dev => dev.deviceId === (d.device && d.device.id))));
                projectId = prj ? prj.id : null;
                if (projectId !== null && !ready) {
                    ready = true;
                    _send(devices.map(dev => ({ p: projectId, d: dev.deviceId, v: Object.fromEntries(dev.tagIds.map(t => [t, [rnd() * 98, Date.now()]])) })), true);
                    resolve();
                }
            } else if (message.t === 'write') {
                stats.writesReceived++;
                if (message.value && typeof message.value === 'object' && message.value.s) {
                    stats.writeDelay.record(Date.now() - message.value.s);
                } else if (typeof message.value === 'number' && message.value > 1e12) {
                    stats.writeDelay.record(Date.now() - message.value);
                }
                ws.send(JSON.stringify({ t: 'result', req: message.req, ok: true }));
            } else if (message.t === 'browse' || message.t === 'attributes') {
                ws.send(JSON.stringify({ t: 'result', req: message.req, ok: true, value: [] }));
            }
        });
    });
    ws.on('close', () => {
        if (ready) {
            stats.gatewayDisconnects++;
        }
        ready = false;
    });
    ws.on('error', () => {});

    function _send(items, snapshot) {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(Object.assign({ t: 'values', items: items }, snapshot ? { snapshot: true } : {})));
        }
    }

    /** send `count` random changes, grouped by device; values 0..100, ~1 % in the alarm range */
    this.tick = function (count) {
        if (!ready || !count) {
            return 0;
        }
        const byDevice = new Map();
        const now = Date.now();
        for (let i = 0; i < count; i++) {
            const pick = tags[Math.floor(rnd() * tags.length)];
            let v = byDevice.get(pick.deviceId);
            if (!v) {
                v = {};
                byDevice.set(pick.deviceId, v);
            }
            v[pick.tagId] = [Math.round(rnd() * 100000) / 1000, now];
        }
        const items = [];
        byDevice.forEach((v, d) => items.push({ p: projectId, d: d, v: v }));
        _send(items, false);
        return count;
    };
    this.close = () => {
        ready = false;
        ws.close();
    };
}

/**
 * One simulated view: subscribes to S tags and records the delay of every value it gets
 */
function SimView(io, options, index, tagIds, stats) {
    const query = { vb: '1' };
    if (options.token) {
        query.token = options.token;
    }
    const socket = io(`${options.url}`, {
        path: `${options.basePath}/socket.io`, transports: ['websocket'], forceNew: true, reconnection: true, query
    });
    this.socket = socket;
    this.connected = new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
    });
    socket.on('connect', () => {
        socket.emit('device-tags-subscribe', { tagsId: tagIds, sendLastValue: false });
    });
    let closing = false;
    socket.on('disconnect', () => {
        if (!closing) {
            stats.disconnects++;
        }
    });
    socket.on('device-values', (message) => {
        const now = Date.now();
        const devices = Array.isArray(message.batch) ? message.batch : [message];
        for (const device of devices) {
            for (const v of (device.values || [])) {
                stats.valuesReceived++;
                if (typeof v.timestamp === 'number' && stats.measuring) {
                    stats.delay.record(now - v.timestamp);
                    stats.delayInterval.record(now - v.timestamp);
                }
            }
        }
        stats.messagesReceived++;
    });
    this.write = function (deviceId, tagId) {
        socket.emit('device-values', { cmd: 'set', var: { source: deviceId, id: tagId, value: Date.now() } });
        stats.writesSent++;
    };
    this.close = () => {
        closing = true;
        socket.close();
    };
}

function verdict(profile, summary) {
    const target = PROFILES[profile];
    const checks = [];
    const add = (name, ok, value, limit) => checks.push({ name, ok, value, limit });
    add('value delay p95 (ms)', summary.delay.p95 <= target.delayP95, summary.delay.p95, target.delayP95);
    add('value delay p99 (ms)', summary.delay.p99 <= target.delayP99, summary.delay.p99, target.delayP99);
    (summary.servers || []).forEach(s => {
        add(`event loop p99 ${s.node} (ms)`, s.eventLoopP99 <= target.eventLoopP99, s.eventLoopP99, target.eventLoopP99);
        add(`history samples dropped ${s.node}`, s.daqDropped === 0, s.daqDropped, 0);
        add(`history queue not growing ${s.node}`, s.daqQueueGrowing === false, s.daqQueueLast, `<= ${s.daqQueueLimit}`);
    });
    add('values received', summary.valuesReceived > 0, summary.valuesReceived, '> 0');
    // the load was really applied and measured: a server that stalls must not pass
    if (summary.targetChangesPerSec) {
        const percent = Math.round(100 * (summary.measuredChangesPerSec || 0) / summary.targetChangesPerSec);
        add('changes sent while measuring (% of target)', percent >= MIN_LOAD_PERCENT, percent, `>= ${MIN_LOAD_PERCENT}`);
    }
    add('value delays measured', summary.delay.count > 0, summary.delay.count, '> 0');
    add('view disconnects', !summary.disconnects, summary.disconnects || 0, 0);
    add('gateway disconnects', !summary.gatewayDisconnects, summary.gatewayDisconnects || 0, 0);
    add('health samples missed', !summary.healthMissed, summary.healthMissed || 0, 0);
    return { pass: checks.every(c => c.ok), checks };
}

function markdown(report) {
    const o = report.options;
    const lines = [];
    lines.push(`# bSCADA load test — ${report.verdict.pass ? 'PASS' : 'FAIL'}${report.invalid ? ' (INVALID: generator overloaded)' : ''}`);
    lines.push('');
    lines.push(`${report.startedAt} · ${o.url} · profile \`${o.profile}\``);
    lines.push('');
    lines.push('| Parameter | Value |', '|---|---|');
    lines.push(`| Tags / devices / gateways | ${o.tags} / ${o.devices} / ${o.gateways} |`);
    lines.push(`| Changes per second | ${Math.round(o.tags * o.rate)} (${o.rate * 100} % of the tags) |`);
    lines.push(`| Views × subscribed tags | ${o.views} × ${o.subscribe} |`);
    lines.push(`| Writes per second | ${o.writes} |`);
    lines.push(`| Duration (warm-up) | ${o.duration} s (${o.warmup} s) |`);
    lines.push('');
    const s = report.summary;
    lines.push('| Result | Value |', '|---|---|');
    lines.push(`| Changes sent | ${s.changesSent} (${s.changesPerSec}/s overall, ${s.measuredChangesPerSec}/s measured, target ${s.targetChangesPerSec}/s) |`);
    lines.push(`| Values received by the views | ${s.valuesReceived} (${s.valuesPerSec}/s, ${s.messagesReceived} messages) |`);
    lines.push(`| Value delay p50 / p95 / p99 / max | ${s.delay.p50} / ${s.delay.p95} / ${s.delay.p99} / ${s.delay.max} ms |`);
    if (s.writesSent) {
        lines.push(`| Writes sent / received / delay p95 | ${s.writesSent} / ${s.writesReceived} / ${s.writeDelay.p95} ms |`);
    }
    lines.push(`| Generator event loop p99 | ${s.generatorLoopP99} ms |`);
    lines.push(`| View / gateway disconnects | ${s.disconnects} / ${s.gatewayDisconnects} |`);
    lines.push(`| Health samples missed | ${s.healthMissed} |`);
    (s.servers || []).forEach(srv => {
        lines.push(`| Server ${srv.node} (${srv.role}) | loop p99 ${srv.eventLoopP99} ms, values in ${srv.valuesInPerSec}/s out ${srv.valuesOutPerSec}/s, history ${srv.daqWrittenPerSec}/s, queue ${srv.daqQueueLast}, dropped ${srv.daqDropped}, rss ${Math.round(srv.rss / 1048576)} MB |`);
    });
    lines.push('');
    lines.push('| Check | Value | Limit | |', '|---|---|---|---|');
    report.verdict.checks.forEach(c => lines.push(`| ${c.name} | ${c.value} | ${c.limit} | ${c.ok ? 'ok' : '**fail**'} |`));
    lines.push('');
    return lines.join('\n');
}

async function run(options, log = console.log) {
    const startedAt = new Date().toISOString();
    const rnd = random(options.seed);
    const { project, layout } = buildProject(options);
    if (options.emitProject) {
        fs.writeFileSync(options.emitProject, JSON.stringify(project, null, 1));
        log(`project written to ${options.emitProject}`);
    }
    options.token = options.token || await signIn(options);
    if (options.setup && options.part === 0) {
        if (!options.replaceProject) {
            throw new Error('--setup replaces the open project of the server: add --replace-project to confirm');
        }
        log(`uploading the test project (${options.tags} tags, ${Object.keys(project.devices).length} devices) as the open project`);
        await api(options, 'POST', '/api/project', project);
        await new Promise(resolve => setTimeout(resolve, 2000));
    }

    const stats = {
        delay: new Histogram(), delayInterval: new Histogram(), writeDelay: new Histogram(), valuesReceived: 0, messagesReceived: 0,
        writesSent: 0, writesReceived: 0, disconnects: 0, gatewayDisconnects: 0, healthMissed: 0,
        changesSent: 0, changesMeasured: 0, measuring: false
    };
    const loop = monitorEventLoopDelay({ resolution: 10 });
    loop.enable();

    // gateways of this part
    const byGateway = new Map();
    layout.forEach(dev => {
        if (!byGateway.has(dev.gateway)) {
            byGateway.set(dev.gateway, []);
        }
        byGateway.get(dev.gateway).push(dev);
    });
    const gateways = [];
    Array.from(byGateway.keys()).forEach((gwId, i) => {
        if (i % options.parts === options.part) {
            gateways.push(new SimGateway(options, gwId, byGateway.get(gwId), random(options.seed + 100 + i), stats));
        }
    });
    await Promise.all(gateways.map(g => g.opened));
    await Promise.race([
        Promise.all(gateways.map(g => g.configured)),
        new Promise((resolve, reject) => setTimeout(() => reject(new Error('gateways not configured within 30 s: is the test project loaded?')), 30000))
    ]);
    log(`${gateways.length} gateways connected`);

    // views of this part
    const io = loadSocketIoClient();
    const allTags = layout.reduce((list, dev) => list.concat(dev.tagIds.map(tagId => ({ deviceId: dev.deviceId, tagId }))), []);
    const views = [];
    for (let i = 0; i < options.views; i++) {
        if (i % options.parts !== options.part) {
            continue;
        }
        const r = random(options.seed + 1000 + i);
        const picked = new Set();
        while (picked.size < Math.min(options.subscribe, allTags.length)) {
            picked.add(allTags[Math.floor(r() * allTags.length)].tagId);
        }
        views.push(new SimView(io, options, i, Array.from(picked), stats));
    }
    await Promise.all(views.map(v => v.connected));
    log(`${views.length} views connected`);

    // health polling
    const health = [];
    const series = [];
    // a server that does not answer within HEALTH_TIMEOUT_MS counts as a missed sample
    const pollHealth = async () => {
        let nodes = [];
        try {
            const status = await api(options, 'GET', '/api/scale/status', undefined, HEALTH_TIMEOUT_MS);
            nodes = (status && status.nodes || []).map(n => n.health).filter(Boolean);
        } catch (err) {
            // older servers: /api/scale/health only
        }
        try {
            if (!nodes.length) {
                nodes = [await api(options, 'GET', '/api/scale/health', undefined, HEALTH_TIMEOUT_MS)];
            }
            health.push({ t: Date.now(), nodes: nodes });
        } catch (err) {
            if (/: 404 /.test(err.message)) {
                // a server without /api/scale (before spec 021): no health, not a stall
                if (!stats.healthUnavailable) {
                    stats.healthUnavailable = true;
                    log('the server has no /api/scale/health: server checks skipped');
                }
                return;
            }
            stats.healthMissed++;
            log(`health not readable: ${err.message.slice(0, 120)}`);
        }
    };

    const perTickTotal = options.tags * options.rate * options.tickMs / 1000;
    const perGateway = gateways.length ? perTickTotal / (byGateway.size || 1) : 0;
    let carry = 0;
    const started = Date.now();
    const measureFrom = started + options.warmup * 1000;
    const endAt = started + options.duration * 1000;
    let last = { t: started, valuesReceived: 0, changesSent: 0 };
    let nextSeries = started + 10000;
    let writeCarry = 0;
    await pollHealth();
    const baseHealth = health.length ? health[health.length - 1] : null;
    while (Date.now() < endAt) {
        const tickStart = Date.now();
        if (!stats.measuring && tickStart >= measureFrom) {
            stats.measuring = true;
            loop.reset();
        }
        carry += perGateway;
        const count = Math.floor(carry);
        carry -= count;
        gateways.forEach(g => {
            const sent = g.tick(count);
            stats.changesSent += sent;
            if (stats.measuring) {
                stats.changesMeasured += sent;
            }
        });
        if (options.writes > 0 && views.length) {
            writeCarry += options.writes * options.tickMs / 1000 / options.parts;
            while (writeCarry >= 1) {
                writeCarry--;
                const view = views[Math.floor(rnd() * views.length)];
                const pick = allTags[Math.floor(rnd() * allTags.length)];
                view.write(pick.deviceId, pick.tagId);
            }
        }
        if (tickStart >= nextSeries) {
            nextSeries += 10000;
            await pollHealth();
            const now = Date.now();
            const point = {
                t: Math.round((now - started) / 1000),
                changesPerSec: Math.round((stats.changesSent - last.changesSent) * 1000 / (now - last.t)),
                valuesPerSec: Math.round((stats.valuesReceived - last.valuesReceived) * 1000 / (now - last.t)),
                delay: stats.delayInterval.snapshot(),
                generatorLoopP99: Math.round(loop.percentile(99) / 1e5) / 10,
                health: health.length ? health[health.length - 1].nodes : []
            };
            series.push(point);
            last = { t: now, valuesReceived: stats.valuesReceived, changesSent: stats.changesSent };
            stats.delayInterval.reset();
            log(`t=${point.t}s changes ${point.changesPerSec}/s, view values ${point.valuesPerSec}/s, delay p95 ${point.delay.p95} ms`);
        }
        const wait = options.tickMs - (Date.now() - tickStart);
        if (wait > 0) {
            await new Promise(resolve => setTimeout(resolve, wait));
        }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));         // last values in flight
    await pollHealth();
    const generatorLoopP99 = Math.round(loop.percentile(99) / 1e5) / 10;
    loop.disable();
    views.forEach(v => v.close());
    gateways.forEach(g => g.close());

    const elapsed = (Date.now() - started) / 1000;
    const measured = Math.max(1, (Date.now() - Math.max(started, measureFrom)) / 1000);
    const lastHealth = health.length ? health[health.length - 1] : null;
    const servers = lastHealth ? lastHealth.nodes.map(n => {
        const base = baseHealth && baseHealth.nodes.find(b => b.node === n.node);
        const queueLimit = 10000;
        return {
            node: n.node, role: n.role, eventLoopP99: n.eventLoop ? n.eventLoop.p99 : 0,
            valuesInPerSec: n.values ? n.values.inPerSec : 0, valuesOutPerSec: n.values ? n.values.outPerSec : 0,
            daqWrittenPerSec: n.daq ? n.daq.writtenPerSec : 0, daqQueueLast: n.daq ? n.daq.queued : 0,
            daqQueueLimit: queueLimit,
            daqQueueGrowing: !!(n.daq && n.daq.queued > queueLimit),
            daqDropped: n.daq ? n.daq.droppedTotal - (base && base.daq ? base.daq.droppedTotal : 0) : 0,
            rss: n.memory ? n.memory.rss : 0
        };
    }) : [];
    const summary = {
        changesSent: stats.changesSent, changesPerSec: Math.round(stats.changesSent / elapsed),
        valuesReceived: stats.valuesReceived, valuesPerSec: Math.round(stats.valuesReceived / elapsed),
        messagesReceived: stats.messagesReceived, delay: stats.delay.snapshot(),
        writesSent: stats.writesSent, writesReceived: stats.writesReceived, writeDelay: stats.writeDelay.snapshot(),
        disconnects: stats.disconnects, gatewayDisconnects: stats.gatewayDisconnects, healthMissed: stats.healthMissed,
        measuredChangesPerSec: Math.round(stats.changesMeasured / measured),
        targetChangesPerSec: Math.round(options.tags * options.rate / options.parts),
        generatorLoopP99, servers
    };
    const report = {
        startedAt, options: Object.assign({}, options, { key: options.key ? '***' : '', password: options.password ? '***' : '', token: options.token ? '***' : '' }),
        summary, series, verdict: verdict(options.profile, summary), invalid: generatorLoopP99 > 100
    };
    return report;
}

function write(report, outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
    fs.writeFileSync(path.join(outDir, 'report.md'), markdown(report));
}

async function main() {
    let options;
    try {
        options = parseArgs(process.argv.slice(2));
    } catch (err) {
        console.error(err.message);
        process.exit(3);
    }
    try {
        const report = await run(options);
        const outDir = options.out || path.resolve(process.cwd(), `loadtest-report-${Date.now()}`);
        write(report, outDir);
        console.log(markdown(report));
        console.log(`report: ${outDir}`);
        process.exit(report.invalid ? 2 : (report.verdict.pass ? 0 : 1));
    } catch (err) {
        console.error(`load test failed: ${err && err.message || err}`);
        process.exit(3);
    }
}

module.exports = { parseArgs, buildProject, verdict, markdown, run, write, random, Histogram, PROFILES };

if (require.main === module) {
    main();
}
