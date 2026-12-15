# ADR-004: Bus devices facade with the devices interface

Status: Accepted 2026-12-15

## Context
Alarms, scripts (`$getTag`, `$setTag`, …), the REST API, Node-RED and reports use `runtime.devices`. On a front server no device runs locally; on the project-lease worker most tags belong to other workers. Rewriting every user of `runtime.devices` is large and risky.

## Decision
A facade (`runtime/scale/bus-devices.js`) with the interface of the devices module:
* reads (`getTagValue`, `getDeviceValue`, `getDevicesValues`, status) from the value cache fed by the value stream and the last-values hash;
* writes, browse, enable/disable and device property calls as **commands** to the owning worker's stream, with a deadline (`scale.commandTimeoutMs`), answered on the caller's reply stream;
* local shortcut: for a shard owned by the same process, the call goes to the local devices instance.

## Consequences
* Alarms, scripts and APIs keep their code; the gateway proxy is the precedent of a device read elsewhere.
* Reads are as old as the last received value (at most one window); documented for scripts.
* A command never runs after its deadline: the worker checks it before executing.
