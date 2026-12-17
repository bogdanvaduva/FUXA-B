# Verify report 003: Editing together

| | |
|---|---|
| Gate | **Green** |
| Date | 2026-12-12 |

## 1. Test runs

| Suite | Result |
|---|---|
| Server (mocha, all of `server/test`) | 1491 passing, 66 pending, 0 failing (1473 before phase 4) |
| Client (`node --test test/*.test.cjs`) | 159 tests, 143 pass, 16 fail: the same 16 as before phases 2 to 4 |
| Client lint (changed files) | 0 problems |
| Client production build | OK (committed as "Build") |

## 2. Acceptance criteria

| AC | Evidence |
|---|---|
| AC-1 | `server/test/api/projectRevisionsApi.test.js` AC-1; `client/test/project-revisions.test.cjs` (revisions loaded with the project in the editor) |
| AC-2 | `projectRevisionsApi.test.js` AC-2, and "two saves with the same revision at the same time: one wins, one conflicts"; smoke §3 |
| AC-3 | `projectRevisionsApi.test.js` AC-3; `project-revisions.test.cjs` "sends the loaded revision and keeps the one of the answer" |
| AC-4 | `projectRevisionsApi.test.js` AC-4; the existing `test/storage/projectScope.test.js` API tests (no revision) unchanged |
| AC-5 | `projectRevisionsApi.test.js` AC-5 |
| AC-6 | `project-revisions.test.cjs` "a conflict shows the message once with a reload action" |
| AC-7 | `server/test/integration/editorPresence.test.js` AC-7; `client/test/editor-presence.test.cjs`; smoke §3 |
| AC-8 | `projectRevisionsApi.test.js` AC-8 (the revision is the hash of the stored row); `server/test/runtime/projectRevisions.test.js` |
| AC-9 | §1 |

## 3. Smoke on a real server

`server/main.js`, temporary user folder, security off: `set-view` without `rev` → `{ key: 'views:vs1', rev: r1 }`; save with `r1` → 200 and `r2`; save with `r1` again → `409 { error: 'conflict', rev: r2 }`, and `GET /api/project/view/vs1` still returns the content of the accepted save. Two socket.io clients: the second receives `editor-presence` with the first on `vs1`, then an empty list when the first disconnects.

## 4. Differences from the design

* **`setProjectData` keeps its own command chain** instead of calling `sectionOf` (design §1.1). A test runs every command through the real `setProjectData` and checks that it writes the table and row `sectionOf` gives, so the two rules cannot drift apart silently. The client rule is checked against the server's the same way.
* The editor shows a conflict message only once until the project is reloaded, so a series of refused saves doesn't stack messages.

## 5. Risks and limits

* Two servers saving the same item within a few milliseconds could both pass the check (the lock was per process). Fixed 2026-12-14 (ADR-005, §7).
* Presence was per server (ADR-003); since 2026-12-14 it is shared between the servers of a PostgreSQL store (ADR-004, §6).
* An editor that keeps an outdated view open and switches views saves that view (existing editor behaviour) and now gets the conflict message instead of silently overwriting the newer version.
* Pre-existing, not changed: deleting an item that isn't in the open project's memory writes it instead of deleting it (`setProjectData` `Del*` with `removeX` returning false). Out of scope.

## 6. Amendment 2026-12-14: presence across servers (TASK-007, FR-9)

| AC | Evidence |
|---|---|
| AC-10 | `server/test/runtime/presenceAcrossServers.test.js` (two servers on a fake NOTIFY bus: seen, left, both lists, expiry without heartbeat, `bye`, `ready` → `request`, malformed and capped messages, SQLite unchanged); `server/test/integration/editorPresence.test.js` AC-10 (runtime publishes its editors, remote editors reach the room, no project reload); `server/test/storage/pgPresenceChannel.test.js` (real NOTIFY channel; presence never reaches the project change listener, and keeps running after `listen(null)`; needs `FUXA_TEST_PG`, not run here: no PostgreSQL on this machine). The first version passed presence through the project change callback and broke the `projectStorageSync` PostgreSQL tests in CI (a `ready` message where a project change was expected); presence now has its own callback (`listenPresence`). The backend was also run against a stub `pg` module: `ready` after LISTEN, the other instance receives the message with its origin, the sender ignores its own, a message above 7900 bytes is refused. |
| AC-9 | Server suite: 1720 passing, 87 pending, 0 failing. The client is unchanged. |

## 7. Amendment 2026-12-14: save lock across servers (TASK-008, ADR-005)

| AC | Evidence |
|---|---|
| AC-2 (across servers) | `server/test/runtime/projectRevisions.test.js` "holds the item lock of the store for an item save" (the save runs inside `withItemLock(pid, key)`; without it, as before); `server/test/storage/pgItemLock.test.js` (two backends of one schema: the saves of one item run one after the other and the second reads the first write; different items don't wait; a failing save releases the lock; needs `FUXA_TEST_PG`, not run here: no PostgreSQL on this machine). The existing `projectRevisionsApi.test.js` cases pass unchanged. |
| AC-9 | Server suite: see the spec 015 verify report (same run). |

## 8. Amendment 2026-12-17: quick saves of one item (TASK-009)

Two edits of one view within one save round trip (a chart's Property panel: "Chart to show" then "Date range" within ~0.5 s) showed the conflict message: `ResWebApiService.setServerProjectData` attached the stored revision when the request was sent and stored the new one only when the answer arrived, so the second save carried the old revision and the server answered 409. The saves of one revision key are now sent one after the other.

| AC | Evidence |
|---|---|
| TASK-009 1 | `client/test/project-revisions.test.cjs` "two quick saves of one view are sent one after the other…" (fake server that checks `rev` and answers after 20 ms; fails with the previous `reswebapi.service.ts`). |
| TASK-009 2 | `project-revisions.test.cjs` "saves of different items do not wait for each other". |
| TASK-009 3 | `project-revisions.test.cjs` "a change by another user is still a conflict, and a failed save does not block the next one", "an unsubscribed save releases the queue". |
| Suite | Client `node --test test/*.test.cjs`: 286 passing, 0 failing. |
| Browser | Built client on a scratch server (port 1891, security off), Playwright Chromium, every `/api/projectData` delayed 300 ms: chart Property panel, Show mode History, then "Chart to show" Chart2 and "Date range" Last week 380 ms apart. The three saves of `views:v_main` went out one after the other, each with the `rev` of the previous answer, all answered 200; no toast; the stored view has the chart on `c_2` with `last1w`. Without the delay, picking a chart alone sends two saves at once; they too were serialized and answered 200. |
