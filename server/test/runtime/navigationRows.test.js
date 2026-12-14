'use strict';

const assert = require('assert');
const navigationRows = require('../../runtime/project/navigation-rows');

// groups bitmask of the requester: 1; an item needs one of its 'enabled' bits (0-7)
const groups = (mask) => (context) => !context.permission || ((context.permission & 255) & mask) !== 0;
// role mode: the requester has the roles; an item without roles is not open (like runtime.checkPermission)
const roles = (list) => (context) => !!context.permissionRoles &&
    (!context.permissionRoles.enabled.length || context.permissionRoles.enabled.some(role => list.includes(role)));

describe('Navigation rows filter (spec 015)', function () {

    it('drops the rows the requester may not open and keeps the order', function () {
        const rows = [
            { id: 'a', text: 'A' },
            { id: 'b', text: 'B', permission: 2 },
            { id: 'c', text: 'C', Permission: '1' },
            { id: 'd', text: 'D', bitmask: 4 }
        ];
        assert.deepEqual(navigationRows.filterRows(rows, groups(1)).map(r => r.id), ['a', 'c']);
        assert.deepEqual(navigationRows.filterRows(rows, groups(6)).map(r => r.id), ['a', 'b', 'd']);
    });

    it('drops the descendants of a dropped row (parent column), also deeper ones', function () {
        const rows = [
            { id: 'root', permission: 2 },
            { id: 'child', parent_id: 'root' },
            { id: 'grandchild', Parent: 'child' },
            { id: 'free' },
            { id: 'orphan', parent: 'missing' },
            { id: 'self', parent: 'self' }
        ];
        assert.deepEqual(navigationRows.filterRows(rows, groups(1)).map(r => r.id), ['free', 'orphan', 'self']);
        assert.equal(navigationRows.filterRows(rows, groups(2)).length, 6);
    });

    it('survives a parent cycle', function () {
        const rows = [{ id: 'x', parent: 'y' }, { id: 'y', parent: 'x' }, { id: 'z', parent: 'x', permission: 2 }];
        assert.deepEqual(navigationRows.filterRows(rows, groups(1)).map(r => r.id), ['x', 'y']);
    });

    it('filters nested children arrays', function () {
        const rows = [{ id: 'm', submenu: [{ id: 's1' }, { id: 's2', permission: 2 }] }];
        const result = navigationRows.filterRows(rows, groups(1));
        assert.deepEqual(result, [{ id: 'm', submenu: [{ id: 's1' }] }]);
        assert.equal(rows[0].submenu.length, 2, 'the input rows are not changed');
    });

    it('reads the roles in every form the client accepts', function () {
        const rows = [
            { id: 'list', roles: 'operator, admin' },
            { id: 'json', permissionRoles: '{"show":[],"enabled":["viewer"]}' },
            { id: 'array', role: ['operator'] },
            { id: 'object', permission_roles: { enabled: ['viewer'] } },
            { id: 'none' }
        ];
        assert.deepEqual(navigationRows.filterRows(rows, roles(['operator'])).map(r => r.id), ['list', 'array']);
        assert.deepEqual(navigationRows.filterRows(rows, roles(['viewer'])).map(r => r.id), ['json', 'object']);
    });

    it('keeps malformed rows and answers a single row object like the input', function () {
        assert.deepEqual(navigationRows.filterRows([null, 3, { id: 'a', permission: 2 }], groups(1)), [null, 3]);
        assert.deepEqual(navigationRows.filterRows({ id: 'a' }, groups(1)), { id: 'a' });
        assert.deepEqual(navigationRows.filterRows({ id: 'a', permission: 2 }, groups(1)), []);
        assert.deepEqual(navigationRows.filterRows(null, groups(1)), []);
    });

    it('knows the line of the layout navigation', function () {
        const l1 = { id: 'l1' }, l2 = { id: 'l2' };
        const repeater = { id: 'r1', lines: [l1, l2] };
        assert.ok(navigationRows.isNavigationLine({ navigation: { repeaterData: 'r1', repeaterLine: 'l2' } }, repeater, l2));
        assert.ok(!navigationRows.isNavigationLine({ navigation: { repeaterData: 'r1', repeaterLine: 'l2' } }, repeater, l1));
        // no line chosen, or a line that no longer exists: the first line, like the client
        assert.ok(navigationRows.isNavigationLine({ navigation: { repeaterData: 'r1' } }, repeater, l1));
        assert.ok(navigationRows.isNavigationLine({ navigation: { repeaterData: 'r1', repeaterLine: 'gone' } }, repeater, l1));
        assert.ok(!navigationRows.isNavigationLine({ navigation: { repeaterData: 'r2' } }, repeater, l1));
        assert.ok(!navigationRows.isNavigationLine({ navigation: {} }, repeater, l1));
        assert.ok(!navigationRows.isNavigationLine(null, repeater, l1));
    });
});
