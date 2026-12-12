# ADR-001: Factories instead of module singletons

Status: Accepted 2026-12-12

## Context
`runtime/devices/index.js` and `runtime/storage/daqstorage.js` keep their state in module variables, so a process can hold one device list and one DAQ storage. About 40 callers use them as `runtime.devices` and `runtime.daqStorage`.

## Decision
Wrap each module body in a `create()` factory. The module export is `create()` called once (the instance of the open project) with `create` added to it. Additional project runtimes call `create()`.

## Consequences
* No caller changes; the open project behaves as before.
* The factories take the runtime context at `init`, like today, so a project runtime passes its own context.
* Other singletons (alarms, scripts, ...) can follow the same pattern later.
