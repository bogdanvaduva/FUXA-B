# ADR-002: Only devices and DAQ run per project in phase 3

Status: Accepted 2026-12-12

## Context
The roadmap lists devices, alarms, scripts and DAQ. Alarms keep their history in one store without a project column; scripts run in a sandbox bound to the runtime API of the open project; the scheduler and recipes have their own stores, keyed by view.

## Decision
Phase 3 runs devices and DAQ per project, which covers reading plants and gateways and the live views. Alarms, scripts, scheduler, recipes, notifications and reports stay with the open project and are listed as limits.

## Consequences
* The phase 1 limit "only the active project's values are used" is removed.
* Alarms per project need a project column in the alarm store; this is left for a later phase.
