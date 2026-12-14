'use strict';

// spec 019: a Repeater URL line can be loaded by the server (line.url_server): the URL of the saved
// project is fetched by the server, the line permission and the navigation filter apply like DB lines

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const daqApi = require('../../api/daq');
const repeaterUrl = require('../../runtime/project/repeater-url');

describe('Repeater URL line loaded by the server (spec 019)', function () {
    let server, source, sourceUrl, line, layout, checkGroups, sourceBody, sourceType, sourceStatus, sourceDelay, requests;

    beforeEach(async function () {
        requests = [];
        sourceBody = JSON.stringify({ data: [{ id: 'a' }, { id: 'b', permission: 2 }, { id: 'c', parent: 'b' }] });
        sourceType = 'application/json';
        sourceStatus = 200;
        sourceDelay = 0;
        source = http.createServer((req, res) => {
            requests.push(req.url);
            setTimeout(() => {
                res.writeHead(sourceStatus, { 'Content-Type': sourceType });
                res.end(sourceBody);
            }, sourceDelay);
        });
        await new Promise(resolve => source.listen(0, '127.0.0.1', resolve));
        sourceUrl = `http://127.0.0.1:${source.address().port}/menu.json`;
        layout = null;
        line = { id: 'l1', type: 'url', url: sourceUrl, url_data_type: 'json', url_data_path: 'data', url_server: true };
        const runtime = {
            settings: { secureEnabled: true },
            project: {
                getRepeaters: () => [{ id: 'r1', lines: [line] }],
                getLayout: () => layout
            },
            checkPermission: (permission, ctx) => ({
                show: true,
                enabled: ctx.permissionRoles?.enabled?.length
                    ? ctx.permissionRoles.enabled.some(role => permission?.info?.roles?.includes(role))
                    : (!ctx.permission || (ctx.permission & permission) !== 0)
            }),
            logger: { error() {} }
        };
        checkGroups = () => 1;
        daqApi.init(runtime, (req, res, next) => next(), (req) => checkGroups(req));
        const app = express();
        app.use(daqApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async function () {
        await new Promise(resolve => server.close(resolve));
        source.closeAllConnections && source.closeAllConnections();
        await new Promise(resolve => source.close(resolve));
    });

    function get(query) {
        return new Promise((resolve, reject) => {
            http.get(`http://127.0.0.1:${server.address().port}/api/daq/url/repeater?${query || 'repeater=r1&line=l1'}`, res => {
                let body = '';
                res.on('data', c => body += c);
                res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
            }).on('error', reject);
        });
    }

    it('fetches the URL of the saved project and selects the items by the data path', async function () {
        const res = await get();
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map(row => row.id), ['a', 'b', 'c']);
        assert.deepEqual(requests, ['/menu.json']);
    });

    it('the navigation line answers only the rows the requester may open, and their children', async function () {
        layout = { navigation: { repeaterData: 'r1', repeaterLine: 'l1' } };
        let res = await get();
        assert.deepEqual(res.body.map(row => row.id), ['a']);
        checkGroups = () => 2;
        res = await get();
        assert.deepEqual(res.body.map(row => row.id), ['a', 'b', 'c']);
    });

    it('a line permission is enforced with 403, before the URL is fetched', async function () {
        line.permission = 2;
        let res = await get();
        assert.equal(res.status, 403);
        assert.deepEqual(requests, []);
        checkGroups = () => 2;
        res = await get();
        assert.equal(res.status, 200);
    });

    it('parses CSV like the client', async function () {
        line.url_data_type = 'csv';
        sourceType = 'text/csv';
        sourceBody = 'id;name\r\na;"x;1"\r\nb;"say ""hi"""\r\n';
        const res = await get();
        assert.deepEqual(res.body, [{ id: 'a', name: 'x;1' }, { id: 'b', name: 'say "hi"' }]);
    });

    it('a line not loaded by the server, a DB line or an unknown line answers 404 without a fetch', async function () {
        line.url_server = false;
        assert.equal((await get()).status, 404);
        line.url_server = true;
        line.type = 'db';
        assert.equal((await get()).status, 404);
        line.type = 'url';
        assert.equal((await get('repeater=r1&line=nope')).status, 404);
        assert.deepEqual(requests, []);
    });

    it('a failing source answers 502 with the reason', async function () {
        sourceStatus = 500;
        let res = await get();
        assert.equal(res.status, 502);
        assert.match(res.body.message, /HTTP 500/);
        sourceStatus = 200;
        sourceBody = 'not json';
        res = await get();
        assert.equal(res.status, 502);
        line.url = '/relative/path.json';
        res = await get();
        assert.equal(res.status, 502);
        assert.match(res.body.message, /absolute http\(s\) URLs only/);
    });

    it('a source slower than the time limit or larger than the size limit is refused', async function () {
        sourceDelay = 300;
        await assert.rejects(repeaterUrl.loadItems(line, { timeoutMs: 100 }), /no answer within 100 ms/);
        sourceDelay = 0;
        sourceBody = JSON.stringify({ data: 'x'.repeat(2000) });
        await assert.rejects(repeaterUrl.loadItems(line, { maxBytes: 1000 }), /larger than 1000 bytes/);
    });

    it('maps GitHub file pages to the raw file and refuses other schemes', function () {
        assert.equal(repeaterUrl.resolveUrl('https://github.com/o/r/blob/main/a.json'), 'https://raw.githubusercontent.com/o/r/main/a.json');
        assert.equal(repeaterUrl.resolveUrl('file:///etc/passwd'), null);
        assert.equal(repeaterUrl.resolveUrl('ftp://x/y'), null);
        assert.equal(repeaterUrl.resolveUrl('  '), null);
    });
});
