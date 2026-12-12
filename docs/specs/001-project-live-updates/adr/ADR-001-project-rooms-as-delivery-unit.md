# ADR-001: Project rooms are the unit of live delivery, owned by one live channel module

Status: Accepted · Date: 2026-12-12 · PRD: FR-1, FR-3, FR-9

## Context
Live data is sent with `io.emit` and `io.sockets.sockets` loops in `runtime/index.js`, and directly by `scheduler-service.js` and `recipe-service.js`. Nothing ties an update to a project, so every socket receives everything.

## Decision
* Use one socket.io room per project, named `project:<numeric project id>`.
* Create a live channel module (`server/runtime/live/`), exposed as `runtime.live`. It is the only code that joins or leaves rooms or sends live data: `emitToProject`, `forEachSocketInProject`, `emitToAll` (heartbeat only).
* Every producer goes through it. Direct use of `io.emit` outside the module is no longer allowed.

## Alternatives considered
* **Filter per socket in each producer:** spreads the permission logic everywhere and is easy to forget in a new producer.
* **One socket.io namespace per project:** a namespace is a separate connection on the client. Phase 3 would then need dynamic namespaces, and the client would need a socket per project.
* **Key rooms by project name:** names change on rename, and ids don't.

## Consequences
* There is a single place to audit for leaks.
* Phase 3 only has to pass a different project id.
* Producers must know the project id. Until phase 3, that is the running project's id, cached by the live channel.
