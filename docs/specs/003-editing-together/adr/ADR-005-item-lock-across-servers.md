# ADR-005: The save check of an item holds a lock shared by the servers of a PostgreSQL store

Status: Accepted 2026-12-14. Amends ADR-001 (the revision stays the hash of the stored row).

## Context
The check of the revision and the write of an item run one after the other within one server (`revisions.withLock`, per process). Two servers of one PostgreSQL store that save the same item within a few milliseconds can both pass the check, and the second write overwrites the first without a conflict.

## Decision
On a PostgreSQL store, the check and the write of an item also hold a PostgreSQL session advisory lock named by schema, project id and item (`fuxa_item:<schema>:<pid>:<table>:<name>`). The lock is taken on a connection of a small pool of its own (4 connections), so the save runs its queries on the main pool and the saves holding locks never wait for a connection one of them holds. The other server waits for the lock, then reads the committed row and answers 409.

## Consequences
* The check is exact between servers that run this version. A server of an older version does not take the lock (the editing-together limitation "same version everywhere").
* A server that dies while holding a lock releases it with its connection.
* Up to 4 item saves of one server run at the same time; more wait for a lock connection.
* SQLite stores (one server) are unchanged: only the in-process lock.
