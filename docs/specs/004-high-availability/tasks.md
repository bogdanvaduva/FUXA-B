# Tasks 004: High availability

| | |
|---|---|
| Status | Done 2026-12-12, see [verify-report.md](verify-report.md) |

| Task | Title | FR / AC |
|---|---|---|
| TASK-001 | Lease store (PostgreSQL) and HA module | FR-2, FR-8, AC-3, AC-4 |
| TASK-002 | Runtime: processing only on the active server | FR-1, FR-3, FR-4, AC-1, AC-2, AC-5 |
| TASK-003 | Gateway hub refuses on standby; agent URL list failover | FR-5, FR-6, AC-6, AC-7 |
| TASK-004 | `GET /api/ha/health`, `GET /api/ha/status`, settings | FR-7, AC-8 |
| TASK-005 | Docs and changelog | — |

## TASK-001
1. **Given** two HA modules on one store. **When** both start. **Then** one is active, one standby.
2. **Given** the active one stops renewing. **When** the lease time passes. **Then** the other becomes active.
3. **Given** the active one stops cleanly. **Then** the other becomes active at its next claim.
4. **Given** claims fail. **When** the lease time passes since the last success. **Then** the role is standby.
5. Real PostgreSQL: the upsert gives the lease to one owner and takes it over after expiry.

## TASK-002
1. HA off: processing at start (existing suites).
2. Standby: no device start, `update(set-device)` doesn't touch the devices.
3. Standby → active: processing starts; active → standby: it stops and gateways are closed.

## TASK-003
1. Hub with `accepts` false: close 4503.
2. Agent with [standby, active]: connected to the active one.
3. `server: 'a,b'` and arrays are parsed.

## TASK-004
Health 200/503 without auth; status for admins only.

## TASK-005
`docs/HowTo-High-Availability.md` (nav), `docs/HowTo-Gateway.md`, `docs/Settings.md`, `docs/Architecture.md`, `CHANGELOG.md`.
