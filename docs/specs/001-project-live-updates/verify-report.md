# Verify report 001: Live updates per project

| | |
|---|---|
| Status | **Green**, approved 2026-12-12 |
| PRD | [prd.md](prd.md) |
| Tasks | [tasks.md](tasks.md): TASK-001 to TASK-009 done |
| Date | 2026-12-12 |

## 1. Test runs

| Suite | Command | Result |
|---|---|---|
| Server | mocha (all of `server/test`, programmatic runner; the mocha 10 CLI does not start on Node ≥ 24) | **1429 passing, 66 pending, 0 failing** (baseline before phase 2: 1385 passing) |
| Client | `node --test test/*.test.cjs` | 145 tests, 129 passing, 16 failing. Before phase 2 (`df5e73ea`): 138 tests, 122 passing, the **same 16 failing**. The 7 new tests pass, so nothing regressed |
| Client build | `ng build --configuration production` | OK, committed as "Build" (37b9aa59) |
| Client lint | `npx eslint src/app/_services/hmi.service.ts src/app/_models/hmi.ts` | 0 problems |

The 16 client failures that were already there: 12 in `svg-widget-colors.test.cjs`, because Playwright Chromium isn't installed on this machine, and 4 in `widget-shared-tag-bindings.test.cjs`, which already failed at `df5e73ea`. Neither is related to this feature.

## 2. Acceptance criteria and test evidence

| AC | Evidence | Result |
|---|---|---|
| AC-1 (FR-2, FR-3) | `test/integration/projectLiveUpdates.test.js` "AC-1: a user outside the project group receives nothing of P and is told there is no access". The no-access message in the client: `client/test/project-access.test.cjs` "a denied project-access shows a persistent no-access toast" | Pass |
| AC-2 (FR-3) | `projectLiveUpdates.test.js` "AC-2" | Pass |
| AC-3 (FR-4) | `projectLiveUpdates.test.js` "AC-3: two browsers of P are told that P changed, with P named". The editor prompt and view reload: `project-access.test.cjs` "project-changed of another project is ignored, of the current one or without project reloads as before" | Pass |
| AC-4 (FR-5) | `projectLiveUpdates.test.js` "AC-4". Also `runtimeLive.test.js` "sends a new project-access to every client when restart loads another project", and `project-access.test.cjs` "a project-access of another project reloads the view" and "in the editor a project switch shows the existing reload prompt" | Pass |
| AC-5 (FR-6) | `projectLiveUpdates.test.js` "AC-5"; `liveChannel.test.js` (security off and the running project unknown join `project:none`) | Pass |
| AC-6 (FR-7) | `projectLiveUpdates.test.js` "AC-6"; `runtimeLive.test.js` "does not send a tag the granted client did not subscribe to". Alarm filtering per user: `updateAlarmsStatus` still calls `getAlarmsStatus(getSocketPermission(socket))` for each socket (`runtimeLive.test.js` "sends device status, alarms status, …") | Pass |
| AC-7 (FR-8) | `projectLiveUpdates.test.js` "AC-7"; `runtimeLive.test.js` (TASK-005: set-unauthorized, daq-error, no runtime call for the 12 other requests, requests sent before `project-access` arrives are still served, the admin check still applies, host-interfaces is not gated) | Pass |
| AC-8 (FR-9) | `projectLiveUpdates.test.js` "AC-8"; `runtimeLive.test.js` "sends the heartbeat to every client" | Pass |
| AC-9 (FR-10) | `projectLiveUpdates.test.js` "AC-9" (through the real `/api/live/connections` router); `test/api/liveApi.test.js` (admin 200, non-admin 401, security off 200) | Pass |
| AC-10 (regression) | Section 1: server 0 failing; client failures the same as before phase 2 | Pass |

## 3. Requirements traceability

| FR | Implemented in | Covered by |
|---|---|---|
| FR-1 | `runtime/live` attach on connect, `reattachAll` on start | liveChannel AC-1/7, runtimeLive TASK-002 |
| FR-2 | `live._attach` with `canAccessProject`; client toast | AC-1, liveChannel AC-2/3/4/6 |
| FR-3 | runtime emitters, scheduler and recipe through `live` | AC-1, AC-2, runtimeLive TASK-003, schedulerRecipeLive |
| FR-4 | `project-changed` to the running room, with `project`; client filter | AC-3 |
| FR-5 | `reattachAll` after `project.load()`; client reload on a different id | AC-4 |
| FR-6 | security off: grant, and the `project:none` fallback | AC-5 |
| FR-7 | subscription filter inside `forEachSocketInRunning` | AC-6, schedulerRecipeLive R1 |
| FR-8 | `requireProject` gate on the socket requests | AC-7 |
| FR-9 | `emitToAll` for the heartbeat | AC-8 |
| FR-10 | `countByProject`, `GET /api/live/connections` | AC-9 |

The design §2 rule (no `io.emit` / `io.sockets.sockets` outside `runtime/live`) is checked by `test/runtime/noDirectEmit.test.js`.

## 4. Differences from the design

These are implementation details. The contracts in design.md and data-model.md didn't change.

1. **`runtime.emitDeviceValues`** is a new `sendDeviceValues` (the send part of `updateDeviceValues`), not `updateDeviceValues` itself. `updateDeviceValues` also emits `tag-value:changed` to the server-side tag subscribers, which the scheduler's direct broadcast never did, so scheduler values would have gained a side effect. The subscription filter applies, as the plan says (risk R1).
2. **Scheduler initial states**: the scheduler sends its states on every new connection. It now waits for `live.whenAttached(socket)`, because otherwise the new socket isn't yet in the room and misses them.
3. **Test harnesses**: `daqResponseScope.test.js` got `join`/`leave` on its fake socket, waits for the attach of each connection and clears the `project-access` message. One test flushes once before it resolves the pending queries, because a query now waits for the attach. The assertions are unchanged.

## 5. Risks

| ID | Status |
|---|---|
| R1 | Scheduler set and toggle values follow the subscriptions. Covered by `schedulerRecipeLive.test.js` "sends a scheduler set value only to the granted client subscribed to the tag (R1)". Nothing found that relies on the old broadcast. Listed under Changed in the CHANGELOG |
| R2 | `getCurrent()` null during a storage switch: attach falls back (security off: `project:none`; on: `unavailable`). Covered by liveChannel AC-5 |
| R3 | Old clients ignore `project-access`. Data still flows when access is granted; nothing to do |

## 6. Notes

* AC-3 says "changed by another instance or by a save". The runtime part is the external-change path, which is tested. A save on the same instance didn't notify other browsers before this feature and still doesn't. That is outside this feature (PRD "as today").
* Built on Linux, the client build gives SVG and CSS assets new hashes. The content is the same; only the line endings of the sources differ from the previous build.

## 7. Verdict

Every acceptance criterion has passing test evidence. **Gate: green.** Phase 2 is marked Done in `docs/Architecture.md`.

## Amendment 2026-12-13 (ADR-005)

With `secureOnlyEditor` the views get the live values without a sign-in, whatever the project permission. Evidence: `test/integration/projectLiveUpdates.test.js` "with only the editor secured, a browser not signed in gets the live values of a restricted project" (fails without the change, passes with it). Server suite: 1585 passing, 0 failing.
