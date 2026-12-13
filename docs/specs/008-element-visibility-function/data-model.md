# Data model 008: element visibility bindings

No database schema change. The binding is one optional property on the existing element
settings stored in the `views` table items; the PostgreSQL function is an external object
in the same database, owned by the integrator.

## Stored shape (project JSON, `views.items.<elementId>`)

```ts
// GaugeSettings (client/src/app/_models/hmi.ts), additive optional field
visibility?: { fn: string };   // e.g. { fn: 'public.fuxa_element_visible' }
```

| Field | Type | Meaning |
|---|---|---|
| `visibility` | `{ fn: string }`, optional | Present = the element is bound. `fn` is the (optionally schema-qualified) name of the PostgreSQL function that decides visibility. Absent/empty = unbound, today's behaviour (static `hide`, tag actions, permissions). |

Rules: a binding is authoritative for its element (the static `hide` flag is ignored while a
binding is present, ADR-003); the property copies/clones with the element like `hide`/`lock`
(paste in the editor, Repeater template clones, project export/import all carry it as data).

## The function contract (integrator-provided, external)

```sql
CREATE OR REPLACE FUNCTION public.fuxa_element_visible(
    p_username text,     -- session user name ('guest' when not signed in)
    p_groups   integer,  -- numeric groups permission of the session (-1/255 admin markers pass through)
    p_roles    text[],   -- role names in role mode, '{}' otherwise
    p_project  text,     -- project row name ('default' for the default project)
    p_view     text,     -- view id
    p_element  text      -- element id as designed in the view
) RETURNS boolean LANGUAGE sql STABLE AS $$ ... $$;
```

Returning `NULL` counts as *not visible*. The function runs inside a read-only transaction
with a statement timeout (ADR-002); it must not rely on writing.

## Wire shape (client ↔ server)

`GET /api/project/view/:id/visibility?projectId=<scope>` (same scope parameter as the view
route) resolves:

```json
{ "evaluated": true,  "visibility": { "<elementId>": true, "<elementId2>": false } }
{ "evaluated": false, "visibility": {} }
```

| Field | Meaning |
|---|---|
| `evaluated` | `true` on PostgreSQL: the map is authoritative — a bound element missing from it (or `false`) is hidden. `false` on SQLite: bindings were not evaluated; the client falls back to the static `hide` flag per element. |
| `visibility` | One entry per bound element of the stored view, keyed by the designed element id (no panel prefix, no Repeater suffix). Unbound elements are never listed. |

Evaluation failure on PostgreSQL (function missing/erroring, timeout, invalid name) still
answers `200 { evaluated: true, visibility: {} }` — every bound element hidden — and logs the
error on the server. Authentication/project-access failures answer as the view route does
(401/403/404) and return no map.

## Identity inputs (server-derived, per ADR-001)

| Argument | Source |
|---|---|
| `p_username` | `req.userId` of the authenticated request (`'guest'` when unauthenticated/guest, the API-key id for API-key requests) |
| `p_groups` | the numeric permission from `checkGroupsFnc(req)`: the bitmask, or `-1` for admin/API-key/security-off sessions (`authJwt.adminGroups` markers pass through as `-1`) |
| `p_roles` | `info.roles` of the session user in role mode (user cache), else `'{}'` |
| `p_project` | the resolved project row name for the request scope (`'default'` for the default project) |
| `p_view` | the stored view id that was loaded |
| `p_element` | the bound element's designed id |
