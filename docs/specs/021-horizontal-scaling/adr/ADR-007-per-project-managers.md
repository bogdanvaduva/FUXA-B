# ADR-007: Alarms, notifications, scripts and scheduler as per-project factories

Status: Accepted 2026-12-15

## Context
Phase 3 (spec 002) made devices and DAQ factories so a project runtime owns its instances, but alarms, notifications, scripts and the scheduler are singletons bound to the open project. Alarm state and history are already stored per project (spec 007); the scheduler store has no project key.

## Decision
* `alarms`, `notificator`, `scripts` and `scheduler` export `create(context)` besides the open project's instance. The context is the project runtime context (project id, devices, DAQ, events, logger, live emitters to the project room).
* `ProjectRuntime` creates, starts and stops its set with its devices; the open project keeps the module instances, so `runtime.alarmsMgr` / `runtime.scriptsMgr` stay as they are.
* Alarm storage calls take the project id from the context instead of the running project.
* The scheduler store gets a `project` key; existing rows belong to the open project (one-time migration at start, recorded).
* In scaled mode the same set runs on the worker holding the project lease, with the bus devices facade (ADR-004) as `devices`.

## Consequences
* Every running project has alarms, notifications, scripts and scheduler, on one server and in scaled mode.
* Recipes and reports stay with the open project (PRD non-goal).
* Code that reaches the singletons from inside a manager must go through the context; covered by tests with two running projects.
