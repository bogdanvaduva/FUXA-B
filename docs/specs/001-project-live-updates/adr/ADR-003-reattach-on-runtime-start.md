# ADR-003: Re-attach all connections when the runtime starts a project

Status: Accepted · Date: 2026-12-12 · PRD: FR-5

## Context
A project switch can come from opening a project, creating and opening one, switching the storage, or renaming the active project. All of these go through `runtime.restart()` (stop, then start) or `runtime.start()`. An external change from another instance reloads the content of the same project, not a different one.

## Decision
At the end of `runtime.start()`, once the project is loaded, call `live.reattachAll(runningProjectId)`. Every socket leaves its room and runs the ADR-002 check again, and its client is told the result.

## Alternatives considered
* **Hook each API route that switches:** several routes, and easy to miss one later.
* **Watch `settings.storage.project`:** that setting changes before the runtime has the new project loaded, so sockets would receive data from the old project.

## Consequences
* Covers every switch path, including future ones.
* Also re-checks permissions on a plain restart, which is harmless.
* Clients that are told a different project reload it.
