# PRD 004: High availability

| | |
|---|---|
| Status | Approved 2026-12-12 (blanket approval of phases 3 to 5) |
| Roadmap | Phase 5 of [Architecture and roadmap](../../Architecture.md) |

## 1. Problem

Several main servers can share one PostgreSQL project store (they stay in sync through `LISTEN`/`NOTIFY`), but each of them runs the open project fully: every server polls the same PLCs, raises the same alarms, runs the same scripts and records the same history. Two servers therefore can't be used as a primary and a backup. A gateway knows one server URL only, so it stays offline while that server is down.

## 2. Goal

Two or more main servers on one PostgreSQL store form a group in which exactly one server, the active one, processes the open project (devices, alarms, scripts, scheduler, reports, DAQ, the other running projects, gateways). The others are on standby, ready to take over within seconds when the active one stops. Gateways fail over to the active server.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | High availability is off by default; with it off, every server behaves as today. |
| FR-2 | With it on, the servers that open the same project agree, through the project store, on one active server. The active server renews its claim regularly; when it stops renewing, another server takes over after a configurable time. |
| FR-3 | Only the active server reads devices, records history, evaluates alarms and notifications, runs scripts, the scheduler and reports, and runs the projects of `runtimeProjects`. A standby server does none of these. |
| FR-4 | A standby server still serves the editor and the views; edits are written to the store and applied by the active server. |
| FR-5 | A standby server refuses gateway connections with a "standby" answer; the active one accepts them. |
| FR-6 | A gateway can be given several server URLs; it connects to the next one when a server refuses it as standby, can't be reached, or disconnects. |
| FR-7 | Each server exposes its role (active / standby) without authentication for load balancers, and with details for administrators. |
| FR-8 | When the active server stops cleanly, it releases its claim so a standby takes over at once. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1) | **Given** HA off. **When** the server starts. **Then** it processes the project as today and reports role `active`. |
| AC-2 (FR-2, FR-3) | **Given** servers A and B with HA on and the same project. **When** both start. **Then** exactly one is active and processes the project; the other is standby and starts no devices. |
| AC-3 (FR-2) | **Given** A active and B standby. **When** A stops renewing. **Then** after the lease time B becomes active and starts processing. |
| AC-4 (FR-8) | **Given** A active. **When** A stops cleanly. **Then** B becomes active at its next attempt, without waiting for the lease to expire. |
| AC-5 (FR-3) | **Given** B on standby. **When** an engineer saves a device on B. **Then** B doesn't start the device. |
| AC-6 (FR-5) | **Given** B on standby. **When** a gateway connects to B. **Then** it is closed with code 4503. |
| AC-7 (FR-6) | **Given** a gateway with URLs [B, A]. **When** B refuses it as standby. **Then** it connects to A. |
| AC-8 (FR-7) | **Given** A active, B standby. **When** a load balancer calls the health endpoint. **Then** A answers 200 and B 503. |
| AC-9 (regression) | The suites pass. |

## 5. Non-goals

* Several active servers sharing the load (each project on a different server). One active server per group.
* High availability with the SQLite project store (one file, one server).
* Keeping the live values on standby servers: browsers should reach the active server (load balancer with the health endpoint); they reconnect after a failover.
* Backfill of the values while no server was active.
