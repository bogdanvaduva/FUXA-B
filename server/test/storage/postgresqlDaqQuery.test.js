'use strict';

/**
 * PostgreSQL DAQ SQL query (Repeater DB line): not with a login that can read the FUXA project tables
 * (superuser, or DAQ and project storage in the same database with the same login); settings.daqstore.reader
 * runs it with a restricted login; one statement, read only, statement_timeout.
 * Needs FUXA_TEST_PG (docker compose -f test/compose.postgres.yml up -d), else skipped.
 */

const PG_URL = process.env.FUXA_TEST_PG;

describe('PostgreSQL DAQ SQL query', function () {
    this.timeout(30000);
    let expect, Pool, admin, PostgreSQL, storage;
    const suffix = Date.now().toString(36);
    const SCHEMA = `daqq_${suffix}`;
    const READER = `daqq_reader_${suffix}`;
    const READER_PASSWORD = 'reader-pw';
    const logger = { info() {}, warn() {}, error() {}, debug() {} };

    const settings = (reader) => {
        const url = new URL(PG_URL);
        return {
            daqstore: {
                type: 'postgreSQL', url: `postgres://${url.hostname}:${url.port}`, database: url.pathname.slice(1), schema: SCHEMA,
                credentials: { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) },
                reader: reader,
            },
        };
    };

    async function create(reader) {
        storage = PostgreSQL.create(settings(reader), logger, null, { project: { getDevices: () => ({}) } });
        // connected (status open) once the query no longer answers 'not connected'
        for (let i = 0; i < 100; i++) {
            const error = await storage.query('SELECT 1').then(() => null, err => err);
            if (!error || !/not connected/.test(error.message)) {
                return storage;
            }
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('DAQ storage not connected');
    }

    before(async function () {
        if (!PG_URL) {
            this.skip();
        }
        expect = (await import('chai')).expect;
        Pool = require('pg').Pool;
        PostgreSQL = require('../../runtime/storage/postgresql');
        admin = new Pool({ connectionString: PG_URL });
        await admin.query(`DROP ROLE IF EXISTS ${READER}`);
        await admin.query(`CREATE ROLE ${READER} LOGIN PASSWORD '${READER_PASSWORD}'`);
    });

    afterEach(async () => {
        if (storage) {
            storage.close();
            storage = null;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
    });

    after(async () => {
        if (!admin) {
            return;
        }
        await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
        await admin.query(`DROP OWNED BY ${READER}`).catch(() => {});
        await admin.query(`DROP ROLE IF EXISTS ${READER}`);
        await admin.end();
    });

    it('refuses the query with a superuser DAQ login', async () => {
        await create();
        let error;
        await storage.query('SELECT 1 AS x').catch(err => { error = err; });
        expect(error, 'refused').to.be.instanceOf(Error);
        expect(error.message).to.contain('daqstore.reader');
    });

    it('runs the query with the reader login, read only', async () => {
        await create({ user: READER, password: READER_PASSWORD });
        await admin.query(`INSERT INTO ${SCHEMA}.data (tagId, value, dt) VALUES ('t1', '42', 1)`);
        await admin.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO ${READER}`);
        await admin.query(`GRANT SELECT, INSERT ON ${SCHEMA}.data TO ${READER}`);
        expect(await storage.query(`SELECT tagId AS tag, value FROM ${SCHEMA}.data`)).to.deep.equal([{ tag: 't1', value: '42' }]);
        let error;
        await storage.query(`INSERT INTO ${SCHEMA}.data (tagId) VALUES ('x')`).catch(err => { error = err; });
        expect(error && error.message).to.match(/read-only/);
        error = null;
        await storage.query('SELECT 1; SELECT 2').catch(err => { error = err; });
        expect(error, 'one statement').to.be.instanceOf(Error);
    });

    it('spec 028: binds the values of a chart load and stops it at its time limit', async () => {
        await create({ user: READER, password: READER_PASSWORD, statementTimeout: 30000 });
        await admin.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO ${READER}`);
        await admin.query(`GRANT SELECT ON ${SCHEMA}.data TO ${READER}`);
        expect(await storage.query('SELECT $1::text AS a, $2::int AS b', { params: ['x', 2] })).to.deep.equal([{ a: 'x', b: 2 }]);
        expect(storage.sqlDialect).to.equal('postgres');
        let error;
        const started = Date.now();
        await storage.query('SELECT pg_sleep(3)', { params: [], timeoutMs: 300 }).catch(err => { error = err; });
        expect(error && error.code).to.equal('timeout');
        expect(Date.now() - started).to.be.below(2500);
    });

    it('stops a query after reader.statementTimeout', async () => {
        await create({ user: READER, password: READER_PASSWORD, statementTimeout: 200 });
        let error;
        await storage.query('SELECT pg_sleep(3)').catch(err => { error = err; });
        expect(error && error.message).to.match(/statement timeout/);
    });
});
