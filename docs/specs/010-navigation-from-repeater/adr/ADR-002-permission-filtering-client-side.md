# ADR-002 — Permission filtering of DB navigation items on the client

Status: accepted (2026-12-13, user approved spec 010).

## Decision

Static navigation items are filtered on the server when the project is sent
(`_filterProjectPermission` in `server/runtime/project/index.js` removes
top-level items failing `runtime.checkPermission(...).enabled`). DB-sourced
items are fetched by the client after the project load, so the equivalent
filter runs in `SidenavComponent` with `AuthService.checkPermission(item)`
— the client mirror of the same semantics (group bitmask mode and role mode,
including the no-permission defaults).

Filtering applies at both levels for DB items: a hidden parent takes its
children with it, and a child failing the check is not shown under a visible
parent. (Static children are not filtered server-side today; DB children are
filtered — a deliberate, documented difference: DB rows are visible to every
reader of the line endpoint, so the presentation filter is the only gate,
and it must not leak restricted labels.)

## Consequences

- Security note, unchanged from the Repeater endpoint itself: the rows are
  readable by whoever can read the line (reader login / signed-in user);
  filtering hides items, it does not protect the data. Projects needing
  secrecy must not put secrets in menu rows.
- No server change in this spec.
