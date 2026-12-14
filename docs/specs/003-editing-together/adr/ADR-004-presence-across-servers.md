# ADR-004: Presence shared between servers over PostgreSQL NOTIFY

Status: Accepted 2026-12-14. Supersedes ADR-003.

## Context
Engineers of one project often work on different servers of the same PostgreSQL store. With ADR-003 they can't see each other, and their saves of the same view conflict without warning.

## Decision
Every server publishes the editors of its sockets, per project, on the NOTIFY channel `fuxa_presence` of the store: when they change, and every 10 seconds while it has editors. The others keep them for 30 seconds and add them to the list they send to the project room. A server that starts or reconnects to the store asks the others for their editors; a server that stops says `bye`.

## Consequences
* Nothing is stored: a server that dies without `bye` disappears after 30 seconds.
* A separate channel: servers of older versions don't listen to it and are not reloaded by presence messages.
* SQLite stores (one server) are unchanged.
* At most 50 editors per message and project, so a message stays below the NOTIFY payload limit (8000 bytes).
