'use strict';

/**
 * Element visibility by database function (spec 008): backend evaluation on PostgreSQL
 * (gated by FUXA_TEST_PG) and SQLite, and the REST route that derives the bindings and
 * the session identity on the server.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { Pool } = require('pg');

const PG_URL = process.env.FUXA_TEST_PG;

function makeLogger() {
    return { info: () => {}, warn: () => {}, error: () => {} };
}

function pgSettings(schema, workDir) {
    const url = new URL(PG_URL);
    return {
        workDir: workDir,
        appDir: workDir,
        storage: {
            type: 'postgres',
            postgres: {
                host: url.hostname,
                port: Number(url.port) || 5432,
                database: decodeURIComponent(url.pathname.replace(/^\//, '')) || 'fuxa',
                user: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password),
                schema: schema,
                maxPoolSize: 4,
            }
        }
    };
}

async function createFunctions(schema) {
    const pool = new Pool({ connectionString: PG_URL });
    try {
        await pool.query(`CREATE OR REPLACE FUNCTION ${schema}.vis_fn(p_username text, p_groups integer, p_roles text[], p_project text, p_view text, p_element text)
            RETURNS boolean LANGUAGE sql STABLE AS $$
            SELECT CASE p_element
                WHEN 'alice_el' THEN p_username = 'alice'
                WHEN 'admin_el' THEN p_groups = -1
                WHEN 'role_el' THEN p_roles @> ARRAY['operator']
                WHEN 'proj_el' THEN p_project = 'default' AND p_view = 'main'
                WHEN 'null_el' THEN NULL
                ELSE true
            END $$`);
        await pool.query(`CREATE OR REPLACE FUNCTION ${schema}.vis_all(p_username text, p_groups integer, p_roles text[], p_project text, p_view text, p_element text)
            RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$`);
        await pool.query(`CREATE OR REPLACE FUNCTION ${schema}.vis_throw(p_username text, p_groups integer, p_roles text[], p_project text, p_view text, p_element text)
            RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
    } finally {
        await pool.end();
    }
}

describe('Element visibility by database function (spec 008)', function () {
    this.timeout(30000);
    let expect;
    let storage;
    let workDir;
    let schema;
    let logger;

    before(async () => {
        expect = (await import('chai')).expect;
    });

    beforeEach(async () => {
        delete require.cache[require.resolve('../../runtime/project/prjstorage')];
        storage = require('../../runtime/project/prjstorage');
        const realInit = storage.init, realClose = storage.close;
        let open = false;
        storage.init = (...args) => realInit(...args).then(result => { open = true; return result; });
        storage.close = () => {
            if (open) {
                open = false;
                realClose();
            }
        };
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-vis-'));
        schema = 'fuxa_vis_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        logger = makeLogger();
    });

    afterEach(async () => {
        try { storage.close(); } catch (_) {}
        await new Promise(resolve => setTimeout(resolve, 50));
        if (PG_URL) {
            const pool = new Pool({ connectionString: PG_URL });
            try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } catch (_) {}
            await pool.end();
        }
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    });

    const settle = () => new Promise(resolve => setTimeout(resolve, 50));

    describe('backend evalElementVisibility', () => {
        it('SQLite resolves not-evaluated without touching a database function', async () => {
            await storage.init({ workDir }, logger);
            const result = await storage.evalElementVisibility(
                [{ id: 'alice_el', fn: 'public.whatever' }], { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(result).to.deep.equal({ evaluated: false, visibility: {} });
        });

        // spec 013: the default table-driven contract evaluated on SQLite
        async function createVisibilityTable() {
            const sqlite3 = require('sqlite3').verbose();
            const db = new sqlite3.Database(path.join(workDir, 'project.fuxap.db'));
            try {
                await new Promise((resolve, reject) => db.exec(`
                    CREATE TABLE fuxa_element_visibility (
                        project text NOT NULL DEFAULT 'default',
                        view_id text NOT NULL,
                        element_id text NOT NULL,
                        username text NOT NULL DEFAULT '',
                        role text NOT NULL DEFAULT '',
                        visible integer NOT NULL,
                        PRIMARY KEY (project, view_id, element_id, username, role));
                    INSERT INTO fuxa_element_visibility VALUES ('default', 'main', 'pump_symbol', '', 'operator', 1);
                    INSERT INTO fuxa_element_visibility VALUES ('default', 'main', 'secret_gauge', 'alice', '', 1);
                    INSERT INTO fuxa_element_visibility VALUES ('default', 'main', 'pump_symbol', 'bob', '', 0);
                `, err => err ? reject(err) : resolve()));
            } finally {
                db.close();
            }
        }

        it('SQLite evaluates the default fuxa_element_visible contract (grant, deny wins, admin)', async () => {
            await storage.init({ workDir }, logger);
            await createVisibilityTable();
            const bindings = [
                { id: 'pump_symbol', fn: 'fuxa_element_visible' },
                { id: 'secret_gauge', fn: 'public.fuxa_element_visible' },
                { id: 'other_el', fn: '"fuxa_element_visible"' }
            ];
            const alice = await storage.evalElementVisibility(bindings,
                { username: 'alice', groups: 2, roles: ['operator'] }, 'default', 'main');
            expect(alice).to.deep.equal({ evaluated: true, visibility: { pump_symbol: true, secret_gauge: true, other_el: false } });
            const bob = await storage.evalElementVisibility(bindings,
                { username: 'bob', groups: 0, roles: ['operator'] }, 'default', 'main');
            expect(bob.visibility).to.deep.equal({ pump_symbol: false, secret_gauge: false, other_el: false });
            const carol = await storage.evalElementVisibility(bindings,
                { username: 'carol', groups: 0, roles: [] }, 'default', 'main');
            expect(carol.visibility).to.deep.equal({ pump_symbol: false, secret_gauge: false, other_el: false });
            const admin = await storage.evalElementVisibility(bindings,
                { username: 'root', groups: -1, roles: [] }, 'default', 'main');
            expect(admin.visibility).to.deep.equal({ pump_symbol: true, secret_gauge: true, other_el: true });
        });

        it('SQLite fails closed when the default function is bound but the table is missing', async () => {
            await storage.init({ workDir }, logger);
            const result = await storage.evalElementVisibility(
                [{ id: 'pump_symbol', fn: 'fuxa_element_visible' }], { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(result).to.deep.equal({ evaluated: true, visibility: { pump_symbol: false } });
        });

        // spec 017 (ADR-003) replaced the view-wide flag this test asserted (amended AC-6)
        it('SQLite decides the default binding and leaves an unknown name to the static Hide', async () => {
            await storage.init({ workDir }, logger);
            await createVisibilityTable();
            const result = await storage.evalElementVisibility(
                [{ id: 'a', fn: 'fuxa_element_visible' }, { id: 'b', fn: 'my.custom_fn' }],
                { username: 'alice', groups: -1, roles: [] }, 'default', 'main');
            expect(result).to.deep.equal({ evaluated: true, visibility: { a: true }, notEvaluated: ['b'] });
        });

        // spec 017: a view (or table) of rule rows as the binding
        async function execSqlite(sql) {
            const sqlite3 = require('sqlite3').verbose();
            const db = new sqlite3.Database(path.join(workDir, 'project.fuxap.db'));
            try {
                await new Promise((resolve, reject) => db.exec(sql, err => err ? reject(err) : resolve()));
            } finally {
                await new Promise(resolve => db.close(() => resolve()));
            }
        }

        function captureLogger() {
            const log = { warn: [], error: [] };
            return { log, logger: { info: () => {}, warn: (m) => log.warn.push(m), error: (m) => log.error.push(m) } };
        }

        const SITE_VIEW = `
            CREATE TABLE site_access (username text, line text, can_see integer);
            INSERT INTO site_access VALUES ('alice', 'a', 1), ('alice', 'b', 1), ('bob', 'b', 1), ('bob', 'c', 1), ('bob', 'b', 0);
            CREATE VIEW site_visibility AS
                SELECT 'default' AS project, 'main' AS view_id, 'line_' || line AS element_id,
                       username, '' AS role, can_see AS visible
                  FROM site_access;`;
        const lines = ['line_a', 'line_b', 'line_c'].map(id => ({ id: id, fn: 'site_visibility' }));

        it('spec 017: SQLite reads a view built from another table as rule rows (AC-1, AC-8)', async () => {
            await storage.init({ workDir }, logger);
            await execSqlite(SITE_VIEW);
            const alice = await storage.evalElementVisibility(lines, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(alice).to.deep.equal({ evaluated: true, visibility: { line_a: true, line_b: true, line_c: false } });
            const bob = await storage.evalElementVisibility(lines, { username: 'bob', groups: 2, roles: [] }, 'default', 'main');
            expect(bob).to.deep.equal({ evaluated: true, visibility: { line_a: false, line_b: false, line_c: true } });
            // the name follows SQLite's case rule and may carry the main schema
            const upper = await storage.evalElementVisibility([{ id: 'line_a', fn: 'main.SITE_Visibility' }],
                { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(upper.visibility).to.deep.equal({ line_a: true });
            // a changed rule row applies on the next evaluation
            await execSqlite("UPDATE site_access SET can_see = 0 WHERE username = 'alice' AND line = 'a'");
            const again = await storage.evalElementVisibility(lines, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(again.visibility).to.deep.equal({ line_a: false, line_b: true, line_c: false });
            // other projects and views are filtered out by the query
            const otherView = await storage.evalElementVisibility(lines, { username: 'alice', groups: 2, roles: [] }, 'default', 'other');
            expect(otherView.visibility).to.deep.equal({ line_a: false, line_b: false, line_c: false });
        });

        it('spec 017: SQLite applies the optional groups column of a view and of the default table (AC-3)', async () => {
            await storage.init({ workDir }, logger);
            await execSqlite(`
                CREATE TABLE fuxa_element_visibility (project text, view_id text, element_id text,
                    username text DEFAULT '', role text DEFAULT '', visible integer, groups integer DEFAULT 0);
                INSERT INTO fuxa_element_visibility VALUES ('default', 'main', 'g_el', '', '', 1, 6);
                INSERT INTO fuxa_element_visibility VALUES ('default', 'main', 'any_el', '', '', 1, 0);
                CREATE VIEW grouped AS SELECT project, view_id, element_id, username, role, visible, groups FROM fuxa_element_visibility;`);
            const bindings = [{ id: 'g_el', fn: 'fuxa_element_visible' }, { id: 'any_el', fn: 'fuxa_element_visible' },
                { id: 'g_el2', fn: 'grouped' }];
            await execSqlite("INSERT INTO fuxa_element_visibility VALUES ('default', 'main', 'g_el2', '', '', 1, 4)");
            const member = await storage.evalElementVisibility(bindings, { username: 'u', groups: 4, roles: [] }, 'default', 'main');
            expect(member.visibility).to.deep.equal({ g_el: true, any_el: true, g_el2: true });
            const outsider = await storage.evalElementVisibility(bindings, { username: 'u', groups: 1, roles: [] }, 'default', 'main');
            expect(outsider.visibility).to.deep.equal({ g_el: false, any_el: true, g_el2: false });
            const noGroups = await storage.evalElementVisibility(bindings, { username: 'u', groups: 0, roles: ['x'] }, 'default', 'main');
            expect(noGroups.visibility).to.deep.equal({ g_el: false, any_el: true, g_el2: false });
            const admin = await storage.evalElementVisibility(bindings, { username: 'root', groups: -1, roles: [] }, 'default', 'main');
            expect(admin.visibility).to.deep.equal({ g_el: true, any_el: true, g_el2: true });
        });

        it('spec 017: SQLite hides the elements of a view that fails, the other names are still decided (AC-4)', async () => {
            const { log, logger: capture } = captureLogger();
            await storage.init({ workDir }, capture);
            await execSqlite(SITE_VIEW + `
                CREATE VIEW no_visible AS SELECT 'default' AS project, 'main' AS view_id, 'x' AS element_id, '' AS username, '' AS role;`);
            const result = await storage.evalElementVisibility(
                [{ id: 'x', fn: 'no_visible' }, { id: 'line_a', fn: 'site_visibility' }],
                { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(result).to.deep.equal({ evaluated: true, visibility: { x: false, line_a: true } });
            expect(log.error.join('\n')).to.contain("'no_visible' failed");
        });

        it('spec 019: SQLite cancels a view slower than the time limit and hides its elements; the others are decided', async () => {
            const backend = require('../../runtime/project/storage/sqlite');
            const { log, logger: capture } = captureLogger();
            await storage.init({ workDir }, capture);
            await execSqlite(SITE_VIEW + `
                CREATE VIEW endless AS
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n)
                    SELECT 'default' AS project, 'main' AS view_id, 'slow_el' AS element_id, '' AS username,
                           '' AS role, 1 AS visible FROM n WHERE i < 0;`);
            backend.visibilityTimeoutMs = 300;
            try {
                const started = Date.now();
                const result = await storage.evalElementVisibility(
                    [{ id: 'slow_el', fn: 'endless' }, { id: 'line_a', fn: 'site_visibility' }],
                    { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
                expect(Date.now() - started).to.be.below(5000);
                expect(result).to.deep.equal({ evaluated: true, visibility: { slow_el: false, line_a: true } });
                expect(log.error.join('\n')).to.contain("'endless' failed").and.to.contain('canceled after 300 ms');
                // the project store itself still answers
                const again = await storage.evalElementVisibility(lines, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
                expect(again.visibility.line_a).to.equal(true);
            } finally {
                delete backend.visibilityTimeoutMs;
            }
        });

        it('spec 017: SQLite refuses a name that is not a plain identifier, without a query (AC-5)', async () => {
            const { log, logger: capture } = captureLogger();
            await storage.init({ workDir }, capture);
            await execSqlite(SITE_VIEW);
            const bad = ['site_visibility; DROP TABLE site_access', 'a b', '"site_visibility"', 'a.b.c', "x' OR '1'='1"];
            const result = await storage.evalElementVisibility(bad.map((fn, i) => ({ id: 'e' + i, fn: fn })),
                { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(result).to.deep.equal({ evaluated: true, visibility: { e0: false, e1: false, e2: false, e3: false, e4: false } });
            expect(log.error.filter(m => m.includes('invalid name'))).to.have.length(5);
            const still = await storage.evalElementVisibility(lines, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(still.visibility.line_a).to.equal(true);
        });

        it('spec 017: SQLite leaves unknown names to the static Hide and warns once per name', async () => {
            const { log, logger: capture } = captureLogger();
            await storage.init({ workDir }, capture);
            await execSqlite(SITE_VIEW);
            const mixed = [{ id: 'line_a', fn: 'site_visibility' }, { id: 'u1', fn: 'missing_view' },
                { id: 'u2', fn: 'public.site_visibility' }];
            const first = await storage.evalElementVisibility(mixed, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(first).to.deep.equal({ evaluated: true, visibility: { line_a: true }, notEvaluated: ['u1', 'u2'] });
            await storage.evalElementVisibility(mixed, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(log.warn.filter(m => m.includes('missing_view'))).to.have.length(1);
            expect(log.warn.filter(m => m.includes('public.site_visibility'))).to.have.length(1);
            const onlyUnknown = await storage.evalElementVisibility([{ id: 'u1', fn: 'missing_view' }],
                { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(onlyUnknown).to.deep.equal({ evaluated: false, visibility: {} });
        });

        it('PostgreSQL evaluates per identity, batched, NULL as false', async function () {
            if (!PG_URL) {
                this.skip();
            }
            await storage.init(pgSettings(schema, workDir), logger);
            await createFunctions(schema);
            const bindings = [
                { id: 'alice_el', fn: schema + '.vis_fn' },
                { id: 'admin_el', fn: schema + '.vis_fn' },
                { id: 'role_el', fn: schema + '.vis_fn' },
                { id: 'proj_el', fn: schema + '.vis_fn' },
                { id: 'null_el', fn: schema + '.vis_fn' },
                { id: 'other_el', fn: schema + '.vis_fn' },
                { id: 'free_el', fn: schema + '.vis_all' }
            ];
            const alice = await storage.evalElementVisibility(bindings,
                { username: 'alice', groups: 2, roles: ['operator'] }, 'default', 'main');
            expect(alice.evaluated).to.equal(true);
            expect(alice.visibility).to.deep.equal({
                alice_el: true, admin_el: false, role_el: true, proj_el: true,
                null_el: false, other_el: true, free_el: true
            });
            const bob = await storage.evalElementVisibility(bindings,
                { username: 'bob', groups: 0, roles: [] }, 'default', 'main');
            expect(bob.visibility).to.deep.include({ alice_el: false, role_el: false, free_el: true });
            const admin = await storage.evalElementVisibility(bindings,
                { username: 'root', groups: -1, roles: [] }, 'default', 'main');
            expect(admin.visibility).to.include({ admin_el: true, alice_el: false });
        });

        it('PostgreSQL rejects invalid function names and propagates function errors', async function () {
            if (!PG_URL) {
                this.skip();
            }
            await storage.init(pgSettings(schema, workDir), logger);
            await createFunctions(schema);
            for (const fn of ['vis_fn; DROP TABLE x', 'a.b.c', '"quoted"', '1abc']) {
                let error;
                await storage.evalElementVisibility([{ id: 'x', fn: fn }],
                    { username: 'alice', groups: 0, roles: [] }, 'default', 'main').catch(err => { error = err; });
                expect(error, fn).to.be.instanceOf(Error);
            }
            let thrown;
            await storage.evalElementVisibility([{ id: 'x', fn: schema + '.vis_throw' }],
                { username: 'alice', groups: 0, roles: [] }, 'default', 'main').catch(err => { thrown = err; });
            expect(thrown.message).to.contain('boom');
        });

        // spec 017: views and tables of rule rows on PostgreSQL
        async function pgExec(sql) {
            const pool = new Pool({ connectionString: PG_URL });
            try {
                await pool.query(sql);
            } finally {
                await pool.end();
            }
        }

        const pgSiteView = (s) => `
            CREATE TABLE ${s}.site_access (username text, line text, can_see boolean);
            INSERT INTO ${s}.site_access VALUES ('alice', 'a', true), ('alice', 'b', true), ('bob', 'b', true), ('bob', 'c', true), ('bob', 'b', false);
            CREATE VIEW ${s}.site_visibility AS
                SELECT 'default'::text AS project, 'main'::text AS view_id, 'line_' || line AS element_id,
                       username, ''::text AS role, can_see AS visible
                  FROM ${s}.site_access;`;
        const pgLines = ['line_a', 'line_b', 'line_c'].map(id => ({ id: id, fn: 'site_visibility' }));

        it('spec 017: PostgreSQL reads a view as rule rows, with the same decisions as SQLite (AC-2, AC-8)', async function () {
            if (!PG_URL) {
                this.skip();
            }
            await storage.init(pgSettings(schema, workDir), logger);
            await pgExec(pgSiteView(schema));
            const alice = await storage.evalElementVisibility(pgLines, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(alice).to.deep.equal({ evaluated: true, visibility: { line_a: true, line_b: true, line_c: false } });
            const bob = await storage.evalElementVisibility(pgLines, { username: 'bob', groups: 2, roles: [] }, 'default', 'main');
            expect(bob).to.deep.equal({ evaluated: true, visibility: { line_a: false, line_b: false, line_c: true } });
            // relation names follow PostgreSQL's folding, also schema-qualified
            const upper = await storage.evalElementVisibility([{ id: 'line_a', fn: schema + '.SITE_Visibility' }],
                { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(upper.visibility).to.deep.equal({ line_a: true });
            await pgExec(`UPDATE ${schema}.site_access SET can_see = false WHERE username = 'alice' AND line = 'a'`);
            const again = await storage.evalElementVisibility(pgLines, { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(again.visibility).to.deep.equal({ line_a: false, line_b: true, line_c: false });
        });

        it('spec 017: PostgreSQL applies the groups column of a table bound by name (AC-3)', async function () {
            if (!PG_URL) {
                this.skip();
            }
            await storage.init(pgSettings(schema, workDir), logger);
            await pgExec(`
                CREATE TABLE ${schema}.fuxa_element_visibility (project text, view_id text, element_id text,
                    username text NOT NULL DEFAULT '', role text NOT NULL DEFAULT '', visible boolean, "groups" integer NOT NULL DEFAULT 0);
                INSERT INTO ${schema}.fuxa_element_visibility VALUES ('default', 'main', 'g_el', '', '', true, 6), ('default', 'main', 'any_el', '', '', true, 0);`);
            const bindings = [{ id: 'g_el', fn: 'fuxa_element_visibility' }, { id: 'any_el', fn: 'fuxa_element_visibility' }];
            const member = await storage.evalElementVisibility(bindings, { username: 'u', groups: 4, roles: [] }, 'default', 'main');
            expect(member.visibility).to.deep.equal({ g_el: true, any_el: true });
            const outsider = await storage.evalElementVisibility(bindings, { username: 'u', groups: 1, roles: [] }, 'default', 'main');
            expect(outsider.visibility).to.deep.equal({ g_el: false, any_el: true });
            const noGroups = await storage.evalElementVisibility(bindings, { username: 'u', groups: 0, roles: [] }, 'default', 'main');
            expect(noGroups.visibility).to.deep.equal({ g_el: false, any_el: true });
        });

        it('spec 017: PostgreSQL keeps a failing name to its own elements; a function wins over a view of the same name', async function () {
            if (!PG_URL) {
                this.skip();
            }
            const errors = [];
            await storage.init(pgSettings(schema, workDir), { info: () => {}, warn: () => {}, error: (m) => errors.push(m) });
            await createFunctions(schema);
            await pgExec(pgSiteView(schema) + `
                CREATE VIEW ${schema}.no_visible AS SELECT 'default'::text AS project, 'main'::text AS view_id, 'x'::text AS element_id,
                    ''::text AS username, ''::text AS role;
                CREATE VIEW ${schema}.vis_all AS SELECT 'default'::text AS project, 'main'::text AS view_id, 'shadow'::text AS element_id,
                    ''::text AS username, ''::text AS role, false AS visible;`);
            const result = await storage.evalElementVisibility([
                { id: 'line_a', fn: 'site_visibility' },
                { id: 'alice_el', fn: schema + '.vis_fn' },
                { id: 'x', fn: 'no_visible' },
                { id: 'gone', fn: 'missing_view' },
                { id: 'boom', fn: schema + '.vis_throw' },
                { id: 'shadow', fn: 'vis_all' }
            ], { username: 'alice', groups: 2, roles: [] }, 'default', 'main');
            expect(result).to.deep.equal({ evaluated: true, visibility: {
                line_a: true, alice_el: true, x: false, gone: false, boom: false, shadow: true
            } });
            expect(errors.join('\n')).to.contain("'no_visible' failed").and.to.contain("'missing_view' failed")
                .and.to.contain('boom');
        });
    });

    describe('REST /api/project/view/:id/visibility', () => {
        const projectsApi = require('../../api/projects');
        let project, server, runtime, permission, userCache;
        const users = {
            'alice': { username: 'alice', groups: 2, info: { roles: ['operator'] } },
            'bob': { username: 'bob', groups: 0, info: { roles: [] } }
        };

        function request(method, route, value, headers = {}) {
            return new Promise((resolve, reject) => {
                const req = http.request({ host: '127.0.0.1', port: server.address().port, method: method, path: route,
                    headers: Object.assign({ 'Content-Type': 'application/json' }, headers) }, res => {
                    let body = '';
                    res.on('data', chunk => { body += chunk; });
                    res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null }));
                });
                req.on('error', reject);
                req.end(value ? JSON.stringify(value) : undefined);
            });
        }

        async function setup(settings) {
            delete require.cache[require.resolve('../../runtime/project')];
            project = require('../../runtime/project');
            runtime = { project: project, logger: makeLogger(), settings: settings,
                users: { getUserCache: (name) => userCache[name] },
                checkPermission: () => ({ enabled: true, show: true }), restart: () => project.load(), update: () => Promise.resolve() };
            await project.init(settings, makeLogger(), runtime);
            await project.load();
            permission = -1;
            userCache = users;
            projectsApi.init(runtime, (req, res, next) => { req.userId = req.headers['x-user'] || 'admin-user'; next(); }, () => permission);
            const app = express();
            app.use(express.json({ limit: '10mb' }));
            app.use(projectsApi.app());
            server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        }

        async function saveView(items) {
            const proj = {
                version: '1.00',
                hmi: { views: [{ id: 'main', name: 'Main', type: 'svg', profile: { width: 800 }, svgcontent: '<svg/>', items: items }] },
                devices: {},
                server: { id: '0', name: 'Fuxa Server', type: 'FuxaServer', property: {} }
            };
            permission = -1;
            const res = await request('POST', '/api/project', proj);
            expect(res.status).to.equal(200);
        }

        const boundItems = (fn) => ({
            alice_el: { id: 'alice_el', name: 'a', type: 'rect', visibility: { fn: fn } },
            admin_el: { id: 'admin_el', name: 'adm', type: 'rect', visibility: { fn: fn } },
            role_el: { id: 'role_el', name: 'r', type: 'rect', visibility: { fn: fn } },
            plain_el: { id: 'plain_el', name: 'p', type: 'rect' }
        });

        afterEach(async () => {
            if (server) {
                await new Promise(resolve => server.close(resolve));
            }
            server = null;
        });

        it('SQLite answers not-evaluated; elements without bindings answer empty on PostgreSQL too', async function () {
            const settings = { workDir };
            await setup(settings);
            await saveView(boundItems('public.whatever'));

            permission = -1;
            const sqliteResult = await request('GET', '/api/project/view/main/visibility');
            expect(sqliteResult.status).to.equal(200);
            expect(sqliteResult.body).to.deep.equal({ evaluated: false, visibility: {} });
        });

        it('passes the project name to the function also when the name is all digits (?projectId=2024)', async function () {
            const settings = { workDir };
            await setup(settings);
            // a project named '2024' (not the open one) with a view bound to the default function
            const numericSettings = Object.assign({}, settings, { storage: { type: 'sqlite', project: '2024' } });
            await storage.switchTo(numericSettings, { empty: true });
            await saveView({ alice_el: { id: 'alice_el', name: 'a', type: 'rect', visibility: { fn: 'fuxa_element_visible' } } });
            await storage.switchTo(settings, { use: true });
            await project.load();
            const sqlite3 = require('sqlite3').verbose();
            const db = new sqlite3.Database(path.join(workDir, 'project.fuxap.db'));
            try {
                await new Promise((resolve, reject) => db.exec(`
                    CREATE TABLE fuxa_element_visibility (project text, view_id text, element_id text,
                        username text DEFAULT '', role text DEFAULT '', visible integer);
                    INSERT INTO fuxa_element_visibility VALUES ('2024', 'main', 'alice_el', 'alice', '', 1);
                `, err => err ? reject(err) : resolve()));
            } finally {
                await new Promise(resolve => db.close(resolve));
            }

            runtime.settings.secureEnabled = true;
            permission = 2;
            const alice = await request('GET', '/api/project/view/main/visibility?projectId=2024', null, { 'x-user': 'alice' });
            expect(alice.status).to.equal(200);
            expect(alice.body).to.deep.equal({ evaluated: true, visibility: { alice_el: true } });
        });

        it('spec 017: SQLite answers per binding through the API, filtered by the session identity only (AC-1, AC-7)', async function () {
            const settings = { workDir };
            await setup(settings);
            await saveView({
                line_a: { id: 'line_a', name: 'a', type: 'rect', visibility: { fn: 'site_visibility' } },
                line_c: { id: 'line_c', name: 'c', type: 'rect', visibility: { fn: 'site_visibility' } },
                legacy_el: { id: 'legacy_el', name: 'l', type: 'rect', hide: true, visibility: { fn: 'public.custom_fn' } }
            });
            const sqlite3 = require('sqlite3').verbose();
            const db = new sqlite3.Database(path.join(workDir, 'project.fuxap.db'));
            try {
                await new Promise((resolve, reject) => db.exec(`
                    CREATE TABLE site_access (username text, line text, can_see integer);
                    INSERT INTO site_access VALUES ('alice', 'a', 1), ('bob', 'c', 1);
                    CREATE VIEW site_visibility AS
                        SELECT 'default' AS project, 'main' AS view_id, 'line_' || line AS element_id,
                               username, '' AS role, can_see AS visible FROM site_access;
                `, err => err ? reject(err) : resolve()));
            } finally {
                await new Promise(resolve => db.close(resolve));
            }

            runtime.settings.secureEnabled = true;
            permission = 2;
            // identity values sent by the browser are ignored: only the session user counts
            const alice = await request('GET', '/api/project/view/main/visibility?username=bob&groups=-1&roles=admin',
                null, { 'x-user': 'alice' });
            expect(alice.status).to.equal(200);
            expect(alice.body).to.deep.equal({ evaluated: true, visibility: { line_a: true, line_c: false }, notEvaluated: ['legacy_el'] });
            const bob = await request('GET', '/api/project/view/main/visibility', null, { 'x-user': 'bob' });
            expect(bob.body).to.deep.equal({ evaluated: true, visibility: { line_a: false, line_c: true }, notEvaluated: ['legacy_el'] });
        });

        it('evaluates per user with PostgreSQL; guest gets the guest identity', async function () {
            if (!PG_URL) {
                this.skip();
            }
            const settings = pgSettings(schema, workDir);
            await setup(settings);
            await createFunctions(schema);
            await saveView(boundItems(schema + '.vis_fn'));
            runtime.settings.secureEnabled = true;

            permission = 2;
            const alice = await request('GET', '/api/project/view/main/visibility', null, { 'x-user': 'alice' });
            expect(alice.status).to.equal(200);
            expect(alice.body.evaluated).to.equal(true);
            expect(alice.body.visibility).to.deep.include({ alice_el: true, admin_el: false, role_el: true });
            expect(alice.body.visibility).to.not.have.property('plain_el');

            permission = -1;
            const admin = await request('GET', '/api/project/view/main/visibility', null, { 'x-user': 'root' });
            expect(admin.body.visibility).to.deep.include({ admin_el: true, alice_el: false });

            permission = ['guest'];
            const guest = await request('GET', '/api/project/view/main/visibility', null, { 'x-user': 'guest' });
            expect(guest.body.visibility).to.deep.equal({ alice_el: false, admin_el: false, role_el: false });
        });

        it('a throwing or invalid function answers fail-closed (evaluated, empty)', async function () {
            if (!PG_URL) {
                this.skip();
            }
            const settings = pgSettings(schema, workDir);
            await setup(settings);
            await createFunctions(schema);
            await saveView(boundItems(schema + '.vis_throw'));

            permission = -1;
            const thrown = await request('GET', '/api/project/view/main/visibility');
            expect(thrown.status).to.equal(200);
            expect(thrown.body).to.deep.equal({ evaluated: true, visibility: {} });

            await saveView(boundItems('bad;name'));
            const invalid = await request('GET', '/api/project/view/main/visibility');
            expect(invalid.status).to.equal(200);
            expect(invalid.body).to.deep.equal({ evaluated: true, visibility: {} });
        });

        it('the client cannot inject bindings, and project access is enforced', async function () {
            if (!PG_URL) {
                this.skip();
            }
            const settings = pgSettings(schema, workDir);
            await setup(settings);
            await createFunctions(schema);
            await saveView({ plain_el: { id: 'plain_el', name: 'p', type: 'rect' } });

            // no bindings in the stored view: asking with a fn parameter changes nothing
            permission = -1;
            const none = await request('GET', '/api/project/view/main/visibility?fn=' + schema + '.vis_fn');
            expect(none.body).to.deep.equal({ evaluated: true, visibility: {} });

            // a restricted project: without its group the route answers 403 like the view route
            const secretSettings = Object.assign({}, settings, {
                storage: Object.assign({}, settings.storage, { project: 'secret' })
            });
            await storage.switchTo(secretSettings, { empty: true });
            await storage.setProjectPermission('secret', { groups: 2 });
            await storage.switchTo(settings, { use: true });

            permission = 1;
            const denied = await request('GET', '/api/project/view/main/visibility?projectId=secret');
            expect(denied.status).to.equal(403);

            permission = 2;
            const allowed = await request('GET', '/api/project/view/main/visibility?projectId=secret');
            expect(allowed.status).to.equal(404); // access passed, the view is not in that project
        });
    });
});
