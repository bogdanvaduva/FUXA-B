# ADR-002: One function contract per binding, batched into one query per function

## Context

The integrator's function is external ("considered done"); FUXA-B must define the smallest
stable contract it calls, without owning the function body or its schema migrations. Two
shapes were considered (PRD open question 1):

- **Per element:** `fn(username, groups, roles, project, view, element) → boolean`, called
  once per bound element. Simple for the integrator (no need to enumerate a view's elements
  inside SQL), but N calls per view load if implemented naively.
- **Per view (set-returning):** `fn(username, groups, roles, project, view) → TABLE(element text, visible boolean)`.
  One call, but the function must know the view's element ids — fragile when views are edited.

## Decision

Per-element function, **batched by the server**:

- Signature: `fn(p_username text, p_groups integer, p_roles text[], p_project text, p_view text, p_element text) RETURNS boolean`.
  `p_groups` is the numeric groups permission of the session (the `-1`/255 admin markers pass
  through unchanged, mirroring `checkPermission`); `p_roles` is the role list in role mode,
  empty otherwise; guest sessions pass the guest identity with the admin marker when security
  is off, as today.
- The PostgreSQL backend groups a view's bound elements by function name and runs **one
  parameterized query per function**: `unnest` over the element ids with a `LATERAL` call,
  inside a read-only transaction with a statement timeout, on the project-storage pool.
- The function name comes from the binding stored in the project (editor-configured). It is
  validated as an optionally schema-qualified identifier (`name` or `schema.name`, letters/
  digits/underscore) and quoted; all values are parameters. Anything else is refused and
  treated as an evaluation failure (ADR-003).
- Elements sharing a function are evaluated together; different functions cost one query each.

## Consequences

- The integrator writes one small boolean function per rule and reuses it across views and
  elements; editing a view never requires touching the function.
- Cost per view load is one round-trip per distinct function (no per-element chatter), and
  zero when nothing is bound.
- The function executes with the FUXA pool credentials inside a read-only transaction. It is
  integrator-owned code in their database, configured by project editors (the same trust as
  server scripts); FUXA-B adds no sandbox beyond parameterisation, timeout and read-only.
  A function that returns NULL is treated as "not visible".
