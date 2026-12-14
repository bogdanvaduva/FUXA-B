# Verify report 016: A gateway backfill sample sent again is stored once

| | |
|---|---|
| Gate | **Green** |
| Date | 2026-12-14 |

## 1. Test runs

| Suite | Result |
|---|---|
| Server (mocha, all of `server/test`) | 1730 passing, 91 pending, 0 failing (1729 before) |
| Client | unchanged (no client change) |

## 2. Acceptance criteria

| AC | Evidence |
|---|---|
| AC-1 | `server/test/gateway/gatewayPhases.test.js` "spec 016: a backfill chunk sent again (confirmation lost) is not stored twice, also after a reconnection" — fails without the hub change (DAQ gets 1, 2, 1, 2, 3), passes with it |
| AC-2 | the other 13 tests of `gatewayPhases.test.js` pass unchanged (backfill to DAQ, current value not replaced, overflow, persisted file, confirmations, older main server) |
| AC-3 | §1 |

## 3. Limits

* The memory is in the main server process: a restart, or a high-availability failover, between receiving a chunk and confirming it can still store a sample twice (known limitation, narrowed).
* Two different samples of one tag with the same timestamp are treated as the same sample.
