# ADR-003: Presence over the live channel, per server

Status: Superseded by ADR-004 (2026-12-14)

## Context
Editors already hold a socket attached to the project room (phase 2).

## Decision
Presence is kept on the sockets of a server and sent to the project room. It is not shared between servers.

## Consequences
* No storage, no expiry: a disconnect removes the presence.
* With several servers (phase 5) an engineer sees only the editors on the same server; conflicts are still detected across servers by the revisions.
