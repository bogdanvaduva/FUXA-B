# ADR-002: The server attaches each connection to the running project after the REST permission check

Status: Accepted · Date: 2026-12-12 · PRD: FR-1, FR-2, FR-6

## Context
There is one running project per process, and a client can't usefully choose another one for live data before phase 3. Project permissions exist (`canAccessProject`), but the socket layer doesn't check them.

## Decision
* On connection, the server attaches the socket to the running project if `canAccessProject(socketPermission, projectPermission, isAdmin)` allows it. `socketPermission` is the existing `getSocketPermission`. With security off the socket is always allowed.
* If access is denied, the socket stays connected with no room (PRD decision 1).
* The server always tells the client the result: project name and id, and whether access was granted.
* The client doesn't choose a project in this phase. The attach function takes a project id, so phase 3 can add a project the client asks for at connection time.

## Alternatives considered
* **Disconnect denied sockets:** rejected by PRD decision 1. The client also couldn't follow a project switch.
* **Let the client choose now:** there is nothing to choose while one project runs. It would only add API surface to keep stable.

## Consequences
* Guests are checked with their guest permission. Unrestricted projects stay open to them, and restricted ones close to them.
* A permission change applies at the next connection or switch (PRD decision 2).
