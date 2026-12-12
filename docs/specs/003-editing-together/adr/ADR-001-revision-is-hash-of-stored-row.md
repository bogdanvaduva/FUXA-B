# ADR-001: Revision = hash of the stored row

Status: Accepted 2026-12-12

## Context
A revision column needs a schema change in SQLite and PostgreSQL, a migration, and every writer (including older servers on the same store) to increment it.

## Decision
The revision is `sha1(stored value text)`, 16 hex characters, read from the store at check time. A missing row has revision `''`.

## Consequences
* No schema change; rows written by older servers have revisions too.
* Saving identical content keeps the revision, which is correct: nothing changed.
* PostgreSQL normalizes JSON text, so the hash is always taken from the read-back text, never from the request.
