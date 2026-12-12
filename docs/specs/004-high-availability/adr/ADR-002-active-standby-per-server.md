# ADR-002: Active/standby per server, not per project

Status: Accepted 2026-12-12

## Context
A gateway serves the devices of several projects over one connection, and the runtime of the open project shares alarms, scripts and the scheduler with the project runtimes of the same server.

## Decision
The lease is on the open project; its holder is the active server and runs everything (the open project and `runtimeProjects`). The standby servers run nothing.

## Consequences
* One server carries the whole load; no load sharing (non-goal).
* A gateway only needs to find the one active server.
