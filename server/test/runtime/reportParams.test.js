'use strict';

// spec 028 TASK-001: '@name' parameters of the Repeater lines that feed a chart, compiled into bound parameters

const assert = require('node:assert/strict');
const params = require('../../runtime/project/report-params');

describe('report-params (spec 028)', function () {

    describe('compile', function () {
        it('numbers the names by first use, a repeated name keeps its number (SQLite)', function () {
            const r = params.compile("SELECT * FROM t WHERE a = @x AND b = @y AND c = @x", { x: 1, y: 'two' }, 'sqlite');
            assert.equal(r.text, 'SELECT * FROM t WHERE a = ?1 AND b = ?2 AND c = ?1');
            assert.deepEqual(r.params, [1, 'two']);
            assert.deepEqual(r.names, ['x', 'y']);
        });

        it('uses $N on PostgreSQL', function () {
            const r = params.compile('SELECT * FROM t WHERE a = @x AND b = @y AND c = @x', { x: 1 }, 'postgres');
            assert.equal(r.text, 'SELECT * FROM t WHERE a = $1 AND b = $2 AND c = $1');
            assert.deepEqual(r.params, [1, null]);
        });

        it('leaves strings, quoted names and comments as they are', function () {
            const sql = "SELECT '@x', 'it''s @x', \"@x\" FROM t -- @x\nWHERE a = @x /* @x */";
            const r = params.compile(sql, { x: 5 }, 'sqlite');
            assert.equal(r.text, "SELECT '@x', 'it''s @x', \"@x\" FROM t -- @x\nWHERE a = ?1 /* @x */");
            assert.deepEqual(r.params, [5]);
        });

        it('SQLite: backquoted and bracketed names; PostgreSQL: brackets are array indexes', function () {
            assert.equal(params.compile('SELECT `@x`, [@x] FROM t WHERE a = @x', {}, 'sqlite').text, 'SELECT `@x`, [@x] FROM t WHERE a = ?1');
            assert.equal(params.compile('SELECT arr[@i] FROM t', { i: 1 }, 'postgres').text, 'SELECT arr[$1] FROM t');
        });

        it('PostgreSQL: dollar quotes and E strings with backslashes', function () {
            const sql = "SELECT $$ @x $$, $tag$ it's @x $tag$, E'\\' @x', @x";
            const r = params.compile(sql, { x: 1 }, 'postgres');
            assert.equal(r.text, "SELECT $$ @x $$, $tag$ it's @x $tag$, E'\\' @x', $1");
        });

        it('PostgreSQL operators are not parameters: @@, @>, <@, @ x', function () {
            const sql = "SELECT * FROM t WHERE tags @> '{}' AND tsv @@ q AND r <@ s AND @ -5 > 0 AND d = @device";
            const r = params.compile(sql, { device: 'P1' }, 'postgres');
            assert.equal(r.text, "SELECT * FROM t WHERE tags @> '{}' AND tsv @@ q AND r <@ s AND @ -5 > 0 AND d = $1");
            assert.deepEqual(r.names, ['device']);
        });

        it('a name glued to a word or to @ is not a parameter (user@host, @@x)', function () {
            const r = params.compile("SELECT user@host, @@x, @y", { y: 1 }, 'sqlite');
            assert.equal(r.text, 'SELECT user@host, @@x, ?1');
        });

        it('PostgreSQL: a use with IS gets a type from the value, the period as timestamptz', function () {
            const r = params.compile('SELECT * FROM t WHERE @device IS NULL OR device = @device', {}, 'postgres');
            assert.equal(r.text, 'SELECT * FROM t WHERE $1::text IS NULL OR device = $1');
            const typed = params.compile('SELECT * FROM t WHERE (@n IS NULL OR n = @n) AND (@on IS NOT NULL) AND (@x IS NULL) AND (@from IS NULL OR dt >= @from)',
                { n: 2, on: true, x: 1.5, from: '2026-12-01 00:00:00+02:00' }, 'postgres');
            assert.equal(typed.text, 'SELECT * FROM t WHERE ($1::bigint IS NULL OR n = $1) AND ($2::boolean IS NOT NULL) AND ($3::double precision IS NULL) AND ($4::timestamptz IS NULL OR dt >= $4)');
            assert.equal(params.compile('SELECT @device IS NULL', {}, 'sqlite').text, 'SELECT ?1 IS NULL');
        });

        it('dotted names are item paths', function () {
            const r = params.compile('SELECT @tags.PR AS id', { 'tags.PR': 't1' }, 'sqlite');
            assert.equal(r.text, 'SELECT ?1 AS id');
            assert.deepEqual(r.params, ['t1']);
        });

        it('an injection string is only a value, never SQL', function () {
            const evil = "'; DROP TABLE x; --";
            const r = params.compile('SELECT * FROM t WHERE d = @device', { device: evil }, 'postgres');
            assert.equal(r.text.includes('DROP'), false);
            assert.deepEqual(r.params, [evil]);
        });

        it('values that are not scalars bind NULL', function () {
            const r = params.compile('SELECT @a, @b, @c, @d', { a: { x: 1 }, b: [1], c: NaN, d: true }, 'sqlite');
            assert.deepEqual(r.params, [null, null, null, true]);
        });

        it('lists the names', function () {
            assert.deepEqual(params.names("SELECT @to, @from, '@x', @to", 'sqlite'), ['to', 'from']);
        });
    });

    describe('wrapLimit', function () {
        it('wraps the query and removes a trailing semicolon', function () {
            assert.equal(params.wrapLimit('SELECT 1; \n', 5), 'SELECT * FROM (\nSELECT 1\n) AS q LIMIT 5');
        });

        it('keeps a final line comment inside', function () {
            assert.equal(params.wrapLimit('SELECT 1 -- note', 3), 'SELECT * FROM (\nSELECT 1 -- note\n) AS q LIMIT 3');
        });
    });

    describe('values', function () {
        const from = new Date(2026, 11, 1, 0, 0, 0).getTime();
        const to = new Date(2026, 11, 31, 23, 59, 59).getTime();

        it('period for SQLite: local date-times and milliseconds', function () {
            assert.deepEqual(params.periodValues(from, to, 'sqlite'),
                { from: '2026-12-01 00:00:00', to: '2026-12-31 23:59:59', from_ms: from, to_ms: to });
        });

        it('period for PostgreSQL: with the UTC offset of the instant', function () {
            const v = params.periodValues(from, to, 'postgres');
            assert.match(v.from, /^2026-12-01 00:00:00[+-]\d\d:\d\d$/);
            assert.equal(new Date(v.from.replace(' ', 'T')).getTime(), from);
        });

        it('no period when from/to are missing or reversed', function () {
            assert.deepEqual(params.periodValues(undefined, to, 'sqlite'), {});
            assert.deepEqual(params.periodValues(to, from, 'sqlite'), {});
        });

        it('item fields: @ removed, scalars kept, objects and JSON objects flattened', function () {
            const v = params.itemValues({ '@device': 'P1', '@n': 3, '@on': false, '@tags': '{"PR":{"id":"t1"}}', obj: { a: 1 },
                '@list': [1, 2], '@bad name': 'x', '@nan': NaN });
            assert.deepEqual(v, { device: 'P1', n: 3, on: false, tags: '{"PR":{"id":"t1"}}', 'tags.PR.id': 't1', 'obj.a': 1 });
        });

        it('URL: values substituted encoded, user@host untouched', function () {
            const url = params.substituteUrl('https://u@h/x?from=@from_ms&d=@device&e=@missing', { from_ms: 5, device: 'a b&c' });
            assert.equal(url, 'https://u@h/x?from=5&d=a%20b%26c&e=');
        });
    });
});
