'use strict';

const { expect } = require('chai');
const rules = require('../../runtime/project/visibility-rules');

describe('Element visibility rules (spec 017)', () => {
    const alice = { username: 'alice', groups: 2, roles: ['operator'] };
    const row = (element_id, visible, extra) => Object.assign({ element_id, username: '', role: '', visible }, extra || {});

    it('a grant shows, a deny wins over a grant, no row hides', () => {
        const result = rules.decide([
            row('a', true),
            row('b', true), row('b', false, { username: 'alice' }),
            row('other', true)
        ], alice, ['a', 'b', 'c']);
        expect(result).to.deep.equal({ a: true, b: false, c: false });
    });

    it('an administrator (groups -1) sees every element', () => {
        expect(rules.decide([row('a', false)], { username: 'x', groups: -1 }, ['a', 'b']))
            .to.deep.equal({ a: true, b: true });
    });

    it('empty or NULL user name and role mean any; otherwise they must match exactly', () => {
        const rows = [
            row('any', true, { username: null, role: null }),
            row('mine', true, { username: 'alice' }),
            row('bob', true, { username: 'bob' }),
            row('Alice', true, { username: 'Alice' }),
            row('op', true, { role: 'operator' }),
            row('eng', true, { role: 'engineer' })
        ];
        expect(rules.decide(rows, alice, ['any', 'mine', 'bob', 'Alice', 'op', 'eng']))
            .to.deep.equal({ any: true, mine: true, bob: false, Alice: false, op: true, eng: false });
    });

    it('reads visible as boolean, 1/0 and text; NULL neither grants nor denies', () => {
        const rows = [
            row('t1', true), row('t2', 1), row('t3', '1'), row('t4', 'TRUE'),
            row('f1', true), row('f1', false),
            row('f2', true), row('f2', 0),
            row('f3', true), row('f3', '0'),
            row('f4', true), row('f4', 'false'),
            row('n1', null), row('n2', true), row('n2', null)
        ];
        expect(rules.decide(rows, alice, ['t1', 't2', 't3', 't4', 'f1', 'f2', 'f3', 'f4', 'n1', 'n2'])).to.deep.equal({
            t1: true, t2: true, t3: true, t4: true, f1: false, f2: false, f3: false, f4: false, n1: false, n2: true
        });
    });

    it('a row with groups applies only to a user sharing a bit; 0, empty and NULL mean any', () => {
        const rows = [
            row('g6', true, { groups: 6 }), row('g8', true, { groups: 8 }),
            row('g0', true, { groups: 0 }), row('ge', true, { groups: '' }), row('gn', true, { groups: null }),
            row('gs', true, { groups: '2' }), row('gx', true, { groups: 'abc' })
        ];
        const ids = ['g6', 'g8', 'g0', 'ge', 'gn', 'gs', 'gx'];
        expect(rules.decide(rows, alice, ids)).to.deep.equal({
            g6: true, g8: false, g0: true, ge: true, gn: true, gs: true, gx: false
        });
        // a user without groups (role mode) never matches a row with groups, in either direction
        const noGroups = { username: 'alice', groups: 0, roles: ['operator'] };
        expect(rules.decide(rows.concat([row('g0', false, { groups: 4 })]), noGroups, ids)).to.deep.equal({
            g6: false, g8: false, g0: true, ge: true, gn: true, gs: false, gx: false
        });
        // a deny with groups applies only to the users it names
        expect(rules.decide([row('d', true), row('d', false, { groups: 2 })], alice, ['d'])).to.deep.equal({ d: false });
        expect(rules.decide([row('d', true), row('d', false, { groups: 4 })], alice, ['d'])).to.deep.equal({ d: true });
    });

    it('ignores rows of other elements and does not change its input', () => {
        const rows = [row('x', true), row('a', true)];
        const copy = JSON.parse(JSON.stringify(rows));
        expect(rules.decide(rows, alice, ['a'])).to.deep.equal({ a: true });
        expect(rows).to.deep.equal(copy);
    });

    it('normalizes the identity as the backends did (guest, integer groups, string roles)', () => {
        expect(rules.normalizeIdentity(null)).to.deep.equal({ username: 'guest', groups: 0, roles: [] });
        expect(rules.normalizeIdentity({ username: 'a', groups: '3.7', roles: [1] }))
            .to.deep.equal({ username: 'a', groups: 3, roles: ['1'] });
    });

    it('parses plain and schema-qualified identifiers only', () => {
        expect(rules.parseName('a')).to.deep.equal({ schema: null, name: 'a' });
        expect(rules.parseName(' s.a ')).to.deep.equal({ schema: 's', name: 'a' });
        expect(rules.parseName('_x1')).to.deep.equal({ schema: null, name: '_x1' });
        for (const bad of ['a b', 'a;b', '"a"', 'a.b.c', '1a', '', null, 'a.', '.a']) {
            expect(rules.parseName(bad), String(bad)).to.equal(null);
        }
    });
});
