# Plan 008: Element visibility checked by a database function

Approved PRD: [prd.md](prd.md). Approved 2026-12-13 as proposed, including the open questions
(one function per binding, batched by the server; fail closed on evaluation errors; guest
identity mirroring today's full-permission semantics; re-evaluation on view load/reconnect).

## Architecture

```
editor (right panel, beside the Hide checkbox)
        │  GaugeSettings.visibility = { fn: 'schema.fn' }   (saved with the view items)
        ▼
view open ──► GET /api/project/view/:id/visibility?projectId=…        (client, FuxaViewComponent)
                    │  authenticated; permission of the project/view enforced as for the view itself
                    ▼
api/projects (new route) ──► runtime.project.getView (stored items, bindings derived server-side)
                    │            identity from the session: userId + checkGroupsFnc permission
                    ▼
prjstorage.evalElementVisibility(bindings, identity, project, view)     (facade)
                    │
                    └──► storage/postgres: one parameterized SELECT per distinct function,
                         unnest(element ids), read-only transaction, statement timeout
                                  │
                                  ▼
                    integrator's PostgreSQL function ──► boolean per element
                    │
client: decision map elementId → visible, applied in GaugesManager.initElementAdded
        (the point that already applies the static Hide flag), before bindGauge
```

- **The server evaluates, the client only applies.** Visibility decides who may see what, so
  the function call must carry the authenticated identity and must not be influenceable by the
  viewing client: the client sends only the view (and project scope); the server derives the
  bindings from the stored view items and takes the identity from the session. The browser
  never talks to PostgreSQL. See [ADR-001](adr/ADR-001-server-evaluated-per-user.md).
- **One function contract, batched.** Each binding names a function
  `fn(p_username text, p_groups integer, p_roles text[], p_project text, p_view text, p_element text) → boolean`.
  The PostgreSQL backend groups the view's bound elements by function name and evaluates each
  group in a single parameterized query (`unnest` over the element ids, `LATERAL` call), in a
  read-only transaction with a statement timeout, on the project-storage pool. Function names
  are validated as (optionally schema-qualified) identifiers before being quoted into the SQL;
  every value travels as a parameter. See [ADR-002](adr/ADR-002-function-contract-and-batching.md).
- **Fail closed, and nobody sees a flash.** Bound elements are created hidden and only shown
  when the decision says yes; a missing/erroring function, a timeout or an unreachable database
  leaves them hidden and logs on the server. With the SQLite storage the backend method is a
  no-op (no bindings are evaluated, static Hide applies). See
  [ADR-003](adr/ADR-003-fail-closed-and-sqlite.md).
- **Central client application, all element types.** The decision is applied in
  `GaugesManager.initElementAdded` — the single point every view item passes through and that
  already applies `ga.hide` — by element id, for SVG shapes and component controls alike.
  Repeater clones resolve the decision of their template element (the clone settings keep the
  template id before the `_itemKey` suffix is appended); panel/card copies strip their id
  prefix the same way. When a binding is present its decision replaces the static Hide flag
  for that element; elements without a binding are untouched (FR-6).
- **Evaluation timing is view-load only.** The client fetches the map when the view is created
  (after the view itself is resolved, before its elements are bound); reconnect/sign-in
  re-opens views through the existing flows and therefore re-evaluates. One round-trip per
  view load per distinct function; no server-side cache in this version.
- **No project-store schema change.** The binding is one more property on the existing
  `GaugeSettings` JSON stored in the `views` table items; the function is an external object
  in the same PostgreSQL database/schema, created and versioned by the integrator. Works on
  the standby server too (read-only SELECT on the shared store, no lease needed).

## Work packages

| WP | Content | PRD |
|---|---|---|
| WP-1 | `GaugeSettings.visibility` model + editor field beside the Hide checkbox (function name, shown for any selected element), i18n keys, saved/copied with the element like `hide`/`lock` | FR-1, FR-7 |
| WP-2 | PostgreSQL backend `evalElementVisibility` (identifier validation, batching by function, read-only + timeout) + facade forward + interface.md contract; SQLite backend resolves “not evaluated” | FR-2, FR-5 |
| WP-3 | REST `GET /api/project/view/:id/visibility` in `api/projects`: session identity (userId, groups permission, roles, guest/admin semantics of `checkGroupsFnc`), project-access enforcement like the view route, bindings derived from the stored view | FR-2, FR-7 |
| WP-4 | Client: fetch the map in `FuxaViewComponent` before creating the view's elements; apply centrally in `GaugesManager` (bound = hidden until decided, decision replaces static Hide); Repeater clones and panel copies resolve their template element's decision | FR-1, FR-3, FR-4, FR-6 |
| WP-5 | Tests: server (function contract on a real PostgreSQL via the gated suites, identity derivation incl. guest/admin, fail-closed on error, SQLite no-op, project-access refusal) and client (map application incl. pending-hidden, repeater/panel resolution); docs (`Settings.md`/`HowTo` visibility paragraph, `storage-schema.md` note) + CHANGELOG | AC-1…AC-8 |

## Risks and constraints

- **SQL injection surface:** the only interpolated text is the validated, quoted function
  identifier; identity, project, view and element ids are parameters. The function runs with
  the FUXA pool login inside a read-only transaction — it is integrator code in their own
  database, but a `SECURITY DEFINER` function could still read beyond its intent; that trust
  boundary is documented (the function is configured by project editors, like scripts).
- **View-open latency:** one extra round-trip (grouped per function) before bound elements
  appear; unbound views pay nothing (the client only calls when a binding exists, and the
  server answers `{}` immediately for SQLite / no bindings).
- **Two FUXA instances, one store:** evaluation is a pure SELECT, safe on every instance;
  no NOTIFY, no writes, no lease interaction.
- **Client rebuild is required** (editor + runtime changes ship in `client/dist`), following
  the usual separate Build commit.
