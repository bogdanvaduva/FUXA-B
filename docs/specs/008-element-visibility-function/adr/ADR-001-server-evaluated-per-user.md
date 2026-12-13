# ADR-001: Visibility is evaluated on the server with the session identity

## Context

The requested visibility depends on the signed-in user (PRD FR-2). The existing dynamic
mechanisms cannot express that:

- Tag-driven hide/show actions react to **global** tag values — one result for every client —
  and exist only on the element types that implement them.
- A server script could write the function result into a tag (`$setTag`), but the result is
  still shared by all sessions, and scripts have no database-query system function today.
- Evaluating in the browser (client calls PostgreSQL, or client sends its user name for the
  server to trust) would expose credentials/SQL to the client and let a user spoof another
  identity — visibility is an access decision, so neither is acceptable.

## Decision

The **server** evaluates the database function at view load:

- A new authenticated REST route returns, for one view, the visibility decision of its bound
  elements. The client sends only the view id (and the same project scope it already uses);
  the server derives the bindings from the stored view items, so a viewing client cannot
  invent a function name or element list.
- The identity arguments come from the authenticated session on the server side (user id,
  groups permission and roles as computed by the existing `checkGroupsFnc`/user cache;
  guest/admin semantics unchanged when security is off).
- The client receives a plain `{ elementId: boolean }` map and only applies it.

## Consequences

- Per-user visibility works identically in the editor's runtime, standalone views and
  panels; a standby (non-processing) server can answer too, since evaluation is a read-only
  SELECT on the shared store.
- One extra authenticated round-trip per view load that has bindings (nothing for views
  without bindings).
- The function result is a snapshot per view load (PRD FR-4); changing it mid-session takes
  effect on reconnect/reload, exactly like a permissions change today.
