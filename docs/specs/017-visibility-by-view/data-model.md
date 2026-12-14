# Data model 017: element visibility decided by a database view

No FUXA-B schema change and no migration. The binding stays `visibility: { fn: string }` on the
element settings (spec 008); `fn` may now name a view or table. The views, and the optional
`groups` column, are database objects owned by the integrator.

## 1. The stored binding (unchanged)

```ts
// GaugeSettings (client/src/app/_models/hmi.ts)
visibility?: { fn: string };   // a function, view or table: 'site_visibility', 'public.vis_view'
```

| Store | `fn` forms accepted | Resolved as |
|---|---|---|
| PostgreSQL | `name`, `schema.name`; each part `[A-Za-z_][A-Za-z0-9_]*` | a function (exact case) if one exists, else a table, view, materialized view, partitioned or foreign table (database folding), else failure (hidden) |
| SQLite | `fuxa_element_visible` with any schema: the default table (spec 013); `name` or `main.name`: a table or view (case ignored); another schema: unknown | default table, the table or view, or unknown (static Hide) |

## 2. Rule rows (the view contract)

The columns a bound view or table must provide. Other columns are ignored.

| Column | PostgreSQL type | SQLite value | Meaning |
|---|---|---|---|
| `project` | `text` | text | Project name (`'default'` for the default project), as the function receives it in `p_project`. |
| `view_id` | `text` | text | View id. |
| `element_id` | `text` | text | Element id as designed in the view. |
| `username` | `text` | text | User name, exact case; `''` or `NULL` = any user. |
| `role` | `text` | text | Role name (role mode), exact case; `''` or `NULL` = any role. |
| `visible` | `boolean` | `1`/`0` (`'true'`/`'false'` and `'1'`/`'0'` also accepted) | `true` grants, `false` denies; deny wins. `NULL` does neither. |
| `groups` (optional) | `integer` | integer | Group bitmask. `0`, `''` or `NULL` = any groups. Otherwise the row applies only when it shares a bit with the user's groups bitmask; it never applies to a user whose groups are `0`. |

An element is visible to a user when the user is an administrator (groups `-1`), or when a row that
applies to the user grants it and none denies it. The rules are those of the default contract
(spec 008/013); they are applied by FUXA-B (`runtime/project/visibility-rules.js`), not by SQL.

The same optional `groups` column may be added to the default table `fuxa_element_visibility`.
On SQLite FUXA-B reads it; on PostgreSQL the default contract is the integrator's function, which
reads it once updated to the body in § 4.

## 3. Wire shape (`GET /api/project/view/:id/visibility`)

```json
{ "evaluated": true,  "visibility": { "pump": true, "valve": false } }
{ "evaluated": true,  "visibility": { "pump": true }, "notEvaluated": ["legacy_el"] }
{ "evaluated": false, "visibility": {} }
```

| Field | Meaning |
|---|---|
| `evaluated` | `true`: the store evaluated the bindings; a bound element missing from `visibility` and not in `notEvaluated` is hidden (fail closed). `false` (SQLite, every bound name unknown): nothing was evaluated, every bound element follows the static Hide flag (today's answer). |
| `visibility` | One entry per decided element, keyed by the designed element id. |
| `notEvaluated` (new, optional) | SQLite only: the bound elements whose name is neither the default contract nor an existing table or view. They follow the static Hide flag. Absent when empty. |

## 4. Default PostgreSQL function with the `groups` column (docs)

The body the Settings page gives for integrators who add `groups` to `fuxa_element_visibility`.
Without the column, the documented body of spec 008 keeps working.

```sql
ALTER TABLE public.fuxa_element_visibility ADD COLUMN IF NOT EXISTS "groups" integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.fuxa_element_visible(
    p_username text, p_groups integer, p_roles text[],
    p_project text, p_view text, p_element text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_groups = -1
      OR (EXISTS (SELECT 1 FROM public.fuxa_element_visibility g
                   WHERE g.project = p_project AND g.view_id = p_view
                     AND g.element_id = p_element AND g.visible
                     AND (g.username = '' OR g.username = p_username)
                     AND (g.role = '' OR g.role = ANY (p_roles))
                     AND (g."groups" = 0 OR (p_groups > 0 AND (g."groups" & p_groups) <> 0)))
          AND NOT EXISTS (SELECT 1 FROM public.fuxa_element_visibility d
                   WHERE d.project = p_project AND d.view_id = p_view
                     AND d.element_id = p_element AND NOT d.visible
                     AND (d.username = '' OR d.username = p_username)
                     AND (d.role = '' OR d.role = ANY (p_roles))
                     AND (d."groups" = 0 OR (p_groups > 0 AND (d."groups" & p_groups) <> 0))));
$$;
```

Instead of the function, the binding can name the table itself (`fuxa_element_visibility`): FUXA-B
then applies the same rules on PostgreSQL as on SQLite.

## 5. Example view (both stores)

A site table decides which users see the elements of each line:

```sql
CREATE TABLE site_access (username text, line text, can_see integer);   -- integrator data

CREATE VIEW site_visibility AS
  SELECT 'default' AS project, 'main' AS view_id, 'line_' || line AS element_id,
         username, '' AS role, can_see AS visible
    FROM site_access;
```

On PostgreSQL `can_see` would be `boolean` (or `can_see = 1 AS visible`). Bind the elements
`line_a`, `line_b`, … to `site_visibility`.

## 6. Identity (unchanged, spec 008)

| Input | Source | Compared with |
|---|---|---|
| user name | `req.userId` (`'guest'` without a session) | `username` |
| groups | `checkGroupsFnc(req)`: bitmask, `-1` for administrators, API keys and security off | `groups`; `-1` sees all |
| roles | session user's roles in role mode, else `[]` | `role` |
| project | the request's project name (`visibilityProjectName`) | `project` (in the query) |
| view | the stored view id | `view_id` (in the query) |
