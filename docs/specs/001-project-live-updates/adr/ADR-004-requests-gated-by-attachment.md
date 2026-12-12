# ADR-004: Socket requests act only on the attached project

Status: Accepted · Date: 2026-12-12 · PRD: FR-8

## Context
Socket handlers (tag write, device status/property/browse, history query, tags request/subscribe, device enable, recipe cancel) check only `isAuthenticated` or admin rights, never project access.

## Decision
Each handler that touches project data first checks `socket.projectId` (`live.requireAttached`). If the socket isn't attached, the request is refused with the handler's existing "unauthorized" answer (for example `set-unauthorized` for writes) or ignored when the handler has no answer. After that, the existing write and admin checks run unchanged. The request acts on the socket's project, which until phase 3 is the running project.

## Alternatives considered
* **Rely on the absence of data on denied sockets:** writes and history queries would still work.

## Consequences
* Closes the write and query path for users without access to the project.
* Admin-only handlers are unaffected for admins, because admins are always attached.
