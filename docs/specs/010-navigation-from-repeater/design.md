# Design 010 — Navigation items from a Repeater data set

## 1. Model (`client/src/app/_models/hmi.ts`)

```ts
export class NavigationSettings {
    ...
    /** Repeater data set id feeding the menu items at runtime (optional) */
    repeaterData?: string;
    /** Repeater data line id (optional, first line of the data set when unset) */
    repeaterLine?: string;
}
```

Legacy projects have neither field → static behavior, byte-identical.

## 2. Runtime load (`sidenav.component.ts`)

`setLayout(layout)` keeps today's clone/defaults/translation/id pass, then:

```ts
if (this.layout.navigation?.repeaterData) {
    this.loadItemsFromRepeater(this.layout.navigation.repeaterData, this.layout.navigation.repeaterLine);
}
```

`loadItemsFromRepeater(dataId, lineId)`:

1. `const data = this.projectService.getRepeater(dataId)`; missing →
   `console.error`, keep static items (FR-7).
2. `const line = data.lines?.find(l => l.id === lineId) ?? data.lines?.[0]`;
   missing → `console.error`, keep static items.
3. `RepeaterUtils.getItems(line, data.id).subscribe({ next: rows => {...}, error: ... })`
   - next: `items = SidenavComponent.mapRepeaterRowsToNavItems(rows, this.projectService.getViews())`,
     filter each item and child with `authService.checkPermission(item).enabled`,
     assign `this.layout.navigation.items = items`, re-run the same
     translation/id pass used for static items, `changeDetector.detectChanges()`.
   - error: `console.error`, keep static items.

Because `setLayout` is called on every project (re)load
(`home.component.ts` line ~474), a project reload refetches the menu; there is
no polling.

## 3. Pure mapper

`static mapRepeaterRowsToNavItems(rows: any, views: {id, name}[]): NaviItem[]`

- Non-array input: a plain object becomes a one-row list; anything else → `[]`.
- Row → item (columns normalized: lowercase, `[^a-z0-9]` stripped):

| NaviItem field | Columns (first present wins) | Conversion |
|---|---|---|
| `id` | `id`, `itemid`, `key` | `String(value)` when not null/undefined/'' |
| `text` | `text`, `label`, `name`, `title`, `caption` | `String(value)` |
| `view` | `view`, `page`, `viewname`, `viewid` | resolve per FR-4 |
| `link` | `link`, `url`, `href`, `address` | `String(value)` |
| `icon` | `icon`, `iconname`, `materialicon` | `String(value)` |
| `image` | `image`, `img`, `imageurl`, `src` | `String(value)` |
| `permission` | `permission`, `perm`, `access`, `bitmask` | `Number(value)` when finite |
| `permissionRoles` | `permissionroles`, `roles`, `role` | object → copy `{show?, enabled?}` string arrays; JSON string → parse then same; plain string → `{enabled: split(',').trim nonempty}` |
| `children` | `children`, `submenu`, `items` | array → mapped recursively |

- Non-object rows (null, primitives, arrays) are skipped.
- Hierarchy: single pass with an id→item map (first row with a given id wins
  as the attachment target). For each row in order, compute its target root:
  no parent → itself; parent missing/self → itself; otherwise walk the parent
  chain (visited-set guard) to the top-level ancestor — a cycle makes the row
  top-level — and push the item into that root's `children`. A row that itself
  has children from a `children` column keeps them and is appended as-is.
- The mapper does not translate text or assign generated ids; `setLayout`
  does both afterwards for static and DB items alike.

## 4. Editor (`layout-property`)

Navigation tab, right config column, after the logo selector:

- "Navigation items data" `mat-select`: `None` (`''`) + one option per data
  set from `projectService.getRepeaters()` (name, value id), bound to
  `data.layout.navigation.repeaterData`.
- When a data set is selected and it has lines: "Data line" select (line
  names; `''` = first line), bound to `repeaterLine`. Changing the data set
  resets `repeaterLine` to `''`.
- Hint (`*ngIf` data set chosen): items come from that data set at runtime;
  the static list below remains the fallback when the data cannot be loaded.
- New i18n keys: `dlg.layout-lbl-nav-items-data`, `dlg.layout-lbl-nav-items-line`,
  `dlg.layout-nav-items-hint`, `dlg.layout-nav-items-first-line`.

The layout dialog already receives `views`; data sets are read from
`ProjectService` (already injected).

## 5. Running-project migration (TASK-905)

On the running instance (PostgreSQL store, project `default`):

- `ALTER TABLE fuxa.fuxa_menu ADD COLUMN IF NOT EXISTS id int, parent int,
  text text, link text, icon text, image text, permission int,
  permissionroles jsonb` and backfill `text = label`, `id = ord`,
  `permission = 0`; a child row is added to exercise hierarchy
  (e.g. `SensorPress` views under a `Presiuni` parent) — final row set keeps
  the 009 entries.
- New Repeater data set `NavigationMenu`, DB line on `@project-pg`:
  `SELECT id, parent, text, view, link, icon, image, permission, permissionroles
  FROM fuxa.fuxa_menu ORDER BY ord`.
- `layout.navigation.repeaterData` = that data set id; remove the static
  `Meniu` item; delete views `MenuEntry`/`MainMenu` and the old `MainMenu`
  data set. One transaction + `pg_notify('fuxa_project', ...)`.
- Verify: API rows for the line, browser sidenav shows DB items directly
  (no Meniu click), subgroup expands, clicks open the named views.

Rollback: restore the project row snapshot (the script keeps the pre-change
`views`/`data`/`hmi.layout` values and can re-apply them + NOTIFY).
