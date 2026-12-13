# Data model 010 — Navigation settings and row columns

## Project configuration (stored in `hmi.layout.navigation`)

| Field | Type | Meaning |
|---|---|---|
| `repeaterData` | string, optional | Repeater data set id feeding the menu; unset/empty = static items |
| `repeaterLine` | string, optional | Line id inside that data set; unset/empty = first line |

Everything else (`classes`, `mode`, `type`, colors, `logo`, static `items`)
is unchanged. Static `items` remain stored and act as the fallback when the
data set is configured but cannot be loaded.

## Row columns → `NaviItem`

Column matching is normalized (case-insensitive, separators removed):
`parent_id`, `ParentId` and `parent` are the same column.

| NaviItem | Canonical column | Aliases | Notes |
|---|---|---|---|
| `id` | `id` | `item_id`, `key` | referenced by `parent`; missing → generated at load |
| `text` | `text` | `label`, `name`, `title`, `caption` | translated like static texts |
| `view` | `view` | `page`, `view_name`, `view_id` | view id, view **name**, `[link]` or `[alarms]` |
| `link` | `link` | `url`, `href`, `address` | used when `view` is `[link]` |
| `icon` | `icon` | `icon_name`, `material_icon` | Material icon name |
| `image` | `image` | `img`, `image_url`, `src` | image resource path |
| `permission` | `permission` | `perm`, `access`, `bitmask` | numeric group bitmask (group mode) |
| `permissionRoles` | `permissionRoles` | `roles`, `role` | object `{show:[],enabled:[]}`, JSON string of it, or comma-separated role ids → `enabled` |
| `children` | `children` | `submenu`, `items` | nested array of rows, mapped recursively |

Hierarchy column: `parent` (aliases `parent_id`, `parentId`, `pid`) holding
the parent row's `id`.

## Example (the running project's menu table)

```sql
CREATE TABLE fuxa.fuxa_menu (
    id integer, parent integer, text text, view text, link text,
    icon text, image text, permission integer,
    permissionroles jsonb, ord integer
);
-- line SQL:
SELECT id, parent, text, view, link, icon, image, permission, permissionroles
FROM fuxa.fuxa_menu ORDER BY ord;
```
