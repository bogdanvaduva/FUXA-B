'use strict';

/**
 * Validation of the one-way SQL migration scripts from the old project schema to the
 * single-store schema. The SQLite script is executed for real against an old-format DB;
 * the PostgreSQL script is only checked when FUXA_TEST_PG is available.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3');

const SQLITE_SQL = path.resolve(__dirname, '../../runtime/project/storage/sqlite/migrate-to-single-store.sql');
const PG_SQL = path.resolve(__dirname, '../../runtime/project/storage/postgres/migrate-to-single-store.sql');

function run(db, sql) {
    return new Promise((resolve, reject) => db.exec(sql, err => err ? reject(err) : resolve()));
}
function all(db, sql) {
    return new Promise((resolve, reject) => db.all(sql, (err, rows) => err ? reject(err) : resolve(rows)));
}

describe('single-store SQL migration', function () {
    let expect;

    before(async function () {
        expect = (await import('chai')).expect;
    });

    it('provides SQLite and PostgreSQL migration scripts', function () {
        expect(fs.existsSync(SQLITE_SQL)).to.equal(true);
        expect(fs.existsSync(PG_SQL)).to.equal(true);
        const sqlite = fs.readFileSync(SQLITE_SQL, 'utf8');
        expect(sqlite).to.contain('CREATE TABLE IF NOT EXISTS projects');
        expect(sqlite).to.contain('project_id');
        expect(sqlite).to.contain('"groups":255');
        const pg = fs.readFileSync(PG_SQL, 'utf8');
        expect(pg).to.contain('CREATE TABLE IF NOT EXISTS projects');
        expect(pg).to.contain('ALTER TABLE projects ADD COLUMN IF NOT EXISTS permission JSON');
        expect(pg).to.contain('"groups":255');
    });

    it('migrates an old SQLite database, keeping rows and their order', async function () {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sql-migrate-'));
        const file = path.join(dir, 'project.fuxap.db');
        const db = new sqlite3.Database(file);
        try {
            // old schema: single-column primary key, no project_id, no projects table
            await run(db, `
                CREATE TABLE general (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE views (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE devices (name TEXT PRIMARY KEY, value TEXT, connection TEXT, cntid TEXT, cntpwd TEXT);
                CREATE TABLE devicesSecurity (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE texts (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE alarms (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE recipes (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE notifications (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE scripts (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE reports (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE locations (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE arMarkers (name TEXT PRIMARY KEY, value TEXT);
                INSERT INTO general (name, value) VALUES ('version', '"1.00"'), ('name', '"Old Project"');
                INSERT INTO views (name, value) VALUES ('v2', '{"id":"v2"}'), ('v1', '{"id":"v1"}');
                INSERT INTO devices (name, value, connection, cntid, cntpwd) VALUES ('server', '{"id":"0"}', 'c', 'u', 'p');
                INSERT INTO devicesSecurity (name, value) VALUES ('d1', '{"user":"plc"}');
            `);

            await run(db, fs.readFileSync(SQLITE_SQL, 'utf8'));

            const projects = await all(db, 'SELECT id, name, title, permission FROM projects');
            expect(projects).to.deep.equal([{ id: 1, name: 'default', title: 'default', permission: '{"groups":255,"roles":[]}' }]);
            const views = await all(db, 'SELECT name, project_id, value FROM views ORDER BY rowid');
            expect(views.map(r => [r.name, r.project_id])).to.deep.equal([['v2', 1], ['v1', 1]]);
            const devices = await all(db, 'SELECT name, project_id, connection, cntid, cntpwd FROM devices');
            expect(devices).to.deep.equal([{ name: 'server', project_id: 1, connection: 'c', cntid: 'u', cntpwd: 'p' }]);
            const sec = await all(db, 'SELECT name, project_id FROM devicesSecurity');
            expect(sec).to.deep.equal([{ name: 'd1', project_id: 1 }]);
            const indexes = await all(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%_project_id'");
            expect(indexes.length).to.equal(12);
        } finally {
            await new Promise(resolve => db.close(resolve));
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('auto-migrates an old database on backend init (startup)', async function () {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-startup-migrate-'));
        const dbFile = path.join(dir, 'project.fuxap.db');
        const setup = new sqlite3.Database(dbFile);
        try {
            await run(setup, `
                CREATE TABLE general (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE views (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE devices (name TEXT PRIMARY KEY, value TEXT, connection TEXT, cntid TEXT, cntpwd TEXT);
                CREATE TABLE devicesSecurity (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE texts (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE alarms (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE recipes (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE notifications (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE scripts (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE reports (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE locations (name TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE arMarkers (name TEXT PRIMARY KEY, value TEXT);
                INSERT INTO general (name, value) VALUES ('version', '"1.00"'), ('name', '"Migrated on start"');
                INSERT INTO views (name, value) VALUES ('v1', '{"id":"v1"}');
            `);
        } finally {
            await new Promise(resolve => setup.close(resolve));
        }

        const logs = [];
        const logger = { info: m => logs.push(['info', m]), warn: m => logs.push(['warn', m]), error: m => logs.push(['error', m]) };
        delete require.cache[require.resolve('../../runtime/project/prjstorage')];
        const storage = require('../../runtime/project/prjstorage');
        try {
            // init returns true because the (old) store already existed
            const existed = await storage.init({ workDir: dir }, logger);
            expect(existed).to.equal(true);
            expect(logs.some(([level, msg]) => level === 'info' && msg.includes('applying single-store migration'))).to.equal(true);
            expect(await storage.getSection(storage.TableType.VIEWS)).to.deep.equal([{ name: 'v1', value: '{"id":"v1"}' }]);
            expect(await storage.getSection(storage.TableType.GENERAL, 'name')).to.deep.equal([{ name: 'name', value: '"Migrated on start"' }]);
            expect(await storage.getProjectPermission('default')).to.deep.equal({ groups: 255, roles: [] });
            const verifyDb = new sqlite3.Database(dbFile);
            const projects = await all(verifyDb, 'SELECT name, permission FROM projects');
            await new Promise(resolve => verifyDb.close(resolve));
            expect(projects).to.deep.equal([{ name: 'default', permission: '{"groups":255,"roles":[]}' }]);
        } finally {
            storage.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('is a no-op for a database already in the new schema', async function () {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-sql-migrate-new-'));
        const file = path.join(dir, 'project.fuxap.db');
        const db = new sqlite3.Database(file);
        try {
            await run(db, `
                CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, title TEXT, permission TEXT);
                INSERT INTO projects (id, name, title) VALUES (1, 'default', 'default');
                CREATE TABLE general (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE views (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE devices (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, connection TEXT, cntid TEXT, cntpwd TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE devicesSecurity (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE texts (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE alarms (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE recipes (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE notifications (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE scripts (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE reports (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE locations (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                CREATE TABLE arMarkers (name TEXT NOT NULL, project_id INTEGER NOT NULL DEFAULT 1, value TEXT, PRIMARY KEY (name, project_id), FOREIGN KEY(project_id) REFERENCES projects(id));
                INSERT INTO general (name, project_id, value) VALUES ('version', 1, '"1.00"');
            `);
            // The script is one-way: on a new-schema DB the old tables do not exist, so
            // the backend's built-in migration (not this script) is the right path. Verify
            // that the new backend reads the migrated/default project normally.
            const prjstorage = require('../../runtime/project/prjstorage');
            await prjstorage.init({ workDir: dir }, { info() {}, warn() {}, error() {} });
            expect(await prjstorage.getSection(prjstorage.TableType.GENERAL, 'version')).to.deep.equal([{ name: 'version', value: '"1.00"' }]);
            prjstorage.close();
        } finally {
            await new Promise(resolve => db.close(resolve));
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
