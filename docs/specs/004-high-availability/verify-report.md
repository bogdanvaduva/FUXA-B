# Verify report 004: High availability

| | |
|---|---|
| Gate | **Green** |
| Date | 2026-12-12 |

## 1. Test runs

| Suite | Result |
|---|---|
| Server (mocha, all of `server/test`, SQLite) | 1512 passing, 68 pending, 0 failing (1491 before phase 5) |
| Server with PostgreSQL (`FUXA_TEST_PG`, PostgreSQL 19, trust auth) | 1574 passing, 1 pending, 1 failing: "Project storage switch … tests a connection, the saved password is used when empty". It also fails before phase 5 (7f995e94): with trust auth any password is accepted. Not a regression |
| Client | Unchanged by phase 5 |

## 2. Acceptance criteria

| AC | Evidence |
|---|---|
| AC-1 | `server/test/ha/haLease.test.js` AC-1; every existing runtime and integration suite runs with HA off |
| AC-2 | `haLease.test.js` AC-2; `server/test/ha/haRuntime.test.js` AC-2 (both); `server/test/ha/pgLease.test.js` "concurrent claims: exactly one wins"; smoke §3 |
| AC-3 | `haLease.test.js` AC-3, "steps down when the claims fail for the lease time"; `haRuntime.test.js` AC-3; `pgLease.test.js` (takeover after expiry); smoke §3 (SIGKILL: takeover after 5 s with a 6 s lease) |
| AC-4 | `haLease.test.js` AC-4; `haRuntime.test.js` AC-4; `pgLease.test.js` (release); smoke §3 (SIGTERM: takeover in under 1 s) |
| AC-5 | `haRuntime.test.js` AC-5 |
| AC-6 | `server/test/gateway/gatewayFailover.test.js` AC-6, AC-7 (real hubs, close code 4503) |
| AC-7 | `gatewayFailover.test.js` AC-6, AC-7, "moves to the other server when the active one becomes standby", "moves on when a server cannot be reached", "reads a list of servers from the settings" |
| AC-8 | `server/test/api/haApi.test.js` AC-8; smoke §3 |
| AC-9 | §1 |

## 3. Smoke on real servers

Two `server/main.js` processes (A on 18995, B on 18996), each with its own user folder, on one PostgreSQL store (schema `hasmoke`), `ha: { enabled: true, leaseSeconds: 6 }`, security on:

1. Both up: A `200 { role: 'active' }`, B `503 { role: 'standby' }`; `GET /api/ha/status` without a token → 401.
2. SIGTERM on A: B active in under 1 s (lease released), and B's log shows the devices starting.
3. A started again: standby (503) while B is active.
4. SIGKILL on B: A active after 5 s.

The first run found a bug: a server that should process the project never finished starting ("FUXA-B started!" missing, no port). `jobsMgr.start()` never resolved. The old `start()` resolved on the first manager and hid it; `startProcessing()` waits for every manager. Fixed in 18b3998f (`runtime/jobs`, with jobs added to `test/runtime/managerStartLifecycle.test.js`). The harness stubs the managers, so the unit tests could not see it.

## 4. Differences from the design

* `start()` claims the lease first (`ha.start()`), then starts processing or reattaches the clients as standby, instead of reattaching first (design §2.3). The result is the same; it avoids starting processing and then stopping it at once on a standby server.
* `main.js` waits at most 3 s for the lease release at `SIGINT`/`SIGTERM`, so a slow database can't block the exit.

## 5. Risks and limits

* One active server per group; standby servers don't share the load (non-goal).
* Browsers on a standby server get no live values; a load balancer with `GET /api/ha/health` steers them to the active one.
* The lease is per open project: keep the same open project on every server of the group.
* No backfill of the values while no server was active (up to the lease time).
* A gateway gets values from the active server only; during a takeover it reconnects within the agent's reconnect delay.
* PostgreSQL itself is a single point of failure unless it is replicated (out of scope).
