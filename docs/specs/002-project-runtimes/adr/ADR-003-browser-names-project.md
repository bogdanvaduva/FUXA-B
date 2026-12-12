# ADR-003: The browser names the project, the server decides

Status: Accepted 2026-12-12

## Context
Phase 2 attaches every socket to the open project. With several running projects a socket must say which one it works on.

## Decision
The browser sends the project name in the socket handshake query (`project`), taken from the page URL (`?project=<name>`). The server attaches the socket to that project's room only if a runtime runs it and the user may access it, with the same rule as phase 2. With no name, the socket is attached to the open project, as before.

## Consequences
* The permission check stays on the server, in the live channel.
* Switching project in a page is a reload with another URL; there is no in-page switch event.
