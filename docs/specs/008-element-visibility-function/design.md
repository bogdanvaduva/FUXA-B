# Design 008: Element visibility checked by a database function

Approved PRD: [prd.md](prd.md); architecture and decisions: [plan.md](plan.md),
[ADR-001](adr/ADR-001-server-evaluated-per-user.md),
[ADR-002](adr/ADR-002-function-contract-and-batching.md),
[ADR-003](adr/ADR-003-fail-closed-and-sqlite.md). Stored shape, function contract and wire
format: [data-model.md](data-model.md).

## 1. Model and editor (`client/`)

- `GaugeSettings.visibility?: { fn: string }` added in `_models/hmi.ts` (additive; views
  saved without it are unchanged).
- Editor right panel, next to the existing Hide checkbox (`editor.component.html`
  `.svg-property` in the transform panel — it already applies to any selected element):
  a *Visibility by function* checkbox + function-name text input, bound through
  `editor.component.ts` handlers mirroring `onHideSelectionToggle`: checking it (or typing a
  name) sets `visibility = { fn: name }`, unchecking/emptying deletes the property. The input
  carries a tooltip that a PostgreSQL project storage is required. New i18n keys in
  `en.json` (`editor.transform-visibility`, `editor.transform-visibility-fn`) following the
  existing `transform-hide` keys.
- Paste/clone already copies the whole `GaugeSettings` object (`editor.component.ts` copies
  `hide`/`lock` explicitly — `visibility` is added to that copy), and project export/import
  carries it as plain JSON.

## 2. Backend (`storage/postgres/index.js`, `storage/sqlite/index.js`, facade, `interface.md`)

New optional backend method, gated in the facade like `queryAsReader`:

```js
evalElementVisibility(bindings, identity, projectName, viewId)
  // bindings: [{ id, fn }] (derived server-side from the stored view, §3)
  // identity: { username: string, groups: number, roles: string[] }
  // resolves { evaluated: boolean, visibility: { [elementId]: boolean } }
```

- **PostgreSQL:** resolves `evaluated: true`. Bindings are grouped by `fn`; per group one
  client from the pool, `BEGIN READ ONLY`, `SET LOCAL statement_timeout` (fixed 5000 ms),
  one parameterized query:

  ```sql
  SELECT e.id AS id, f.visible AS visible
  FROM unnest($6::text[]) AS e(id)
  CROSS JOIN LATERAL (SELECT <fn>($1::text, $2::int, $3::text[], $4::text, $5::text, e.id) AS visible) f
  ```

  `<fn>` is built only from a validated identifier: split on `.`, each part must match
  `^[A-Za-z_][A-Za-z0-9_]*$`, then double-quote each part. An invalid name rejects the group
  (fail-closed at the API layer); `NULL` results map to `false`. Database errors reject.
  No `fuxa_project` NOTIFY (read-only evaluation). The contract section is added to
  `runtime/project/storage/interface.md`.
- **SQLite:** resolves `{ evaluated: false, visibility: {} }` without touching the database.
- **Facade** (`prjstorage.js`): forwards when the backend implements it, otherwise resolves
  `{ evaluated: false, visibility: {} }` (same defensive pattern as `queryAsReader`).
- The method also works on a standby server: the pool is connected there too (editor/views
  run), and the query is read-only.

## 3. REST (`api/projects/index.js`)

`GET /api/project/view/:id/visibility`, secured exactly like `GET /api/project/view/:id`:

1. `permission = checkGroupsFnc(req)`; `pid = resolveProjectId(req)` (same `?projectId=`
   scoping and refusals as the view route).
2. Load the stored view via the existing `getProjectViewFor(pid, id, permission)` — project
   access refusal (403) and not-found (404) behave as the view route. No view content (and no
   function names) is ever returned to the client.
3. Derive bindings from `view.items`: entries with `visibility.fn` non-empty after trim,
   keyed by item id (the designed id, before any client-side panel prefixing).
4. Identity (server-derived, data-model.md): `username = req.userId || 'guest'`;
   `groups` from the permission value — numeric bitmask as-is, `-1` whenever
   `authJwt.haveAdminPermission(permission)` or security is off (the existing admin/guest
   semantics of `verifyGroups`, including API keys), else the user-cache `groups` in role
   mode; `roles` from the user cache `info.roles` in role mode, else `[]`.
5. `projectName` = the resolved project's row name (`'default'` for the default project),
   obtained from the same resolver the view route uses — never from a client parameter.
6. Call `prjstorage.evalElementVisibility(...)`. On success answer the wire shape
   (data-model.md). On failure log `api project view visibility: …` and answer
   `200 { evaluated: true, visibility: {} }` when the storage is PostgreSQL (fail closed,
   ADR-003), `{ evaluated: false, visibility: {} }` otherwise — the view still loads.

## 4. Client runtime (`fuxa-view`, `gauges`, `repeater`, services)

- `ResWebApiService.getStorageViewVisibility(id)` mirrors `getStorageView` (same
  `RuntimeProject.get()` `projectId` parameter), returning the wire shape; the demo/offline
  service returns `{ evaluated: false, visibility: {} }`.
- **Fetch point:** `FuxaViewComponent.loadResolvedHmi` — after the view is resolved (and
  scoped for panels) but before `loadWatch`, if any item has a binding: await the map, then
  continue; views without bindings keep today's synchronous path (incl. the `loadPage`
  resize timing). A fetch failure continues with `{ evaluated: true, visibility: {} }`
  for PostgreSQL-shaped answers the client cannot distinguish — the client treats a rejected
  fetch the same way (bound elements hidden) and logs to the console.
- **Application point (central):** `GaugesManager.initElementAdded` already applies
  `ga.hide` for every item (`isview && ga.hide → display none`). It gains an optional
  trailing visibility context `{ evaluated: boolean, visibility: Record<string, boolean>, prefix?: string }`
  threaded from `FuxaViewComponent.loadWatch` (and from the Repeater, §below):
  - bound (`ga.visibility?.fn`) and `evaluated`: element shown only if the map resolves its
    id to `true` — lookup tries `ga.id`, then `ga.id` minus the context `prefix`
    (panel/card/dialog scoping via `scopeView`), missing/`false` → `display: none`
    *(amended 2026‑12‑14: the element is removed and `initElementAdded` returns `null`
    before any signal is added; `loadWatch` skips it — `GaugesManager.isRemovedByVisibility`;
    the Repeater removes the clone in `applyVisibility`)*;
  - bound and not `evaluated` (SQLite): the static `ga.hide` applies as today;
  - unbound: today's behaviour untouched, including tag hide/show actions in `bindGauge`
    (a binding does not disable actions other than the static flag, ADR-003).
  The decision is a small pure helper on `GaugesManager` (effective display for a settings
  object + context) so it is unit-testable in the `client/test/*.test.cjs` harness.
- **Repeater:** the template view's map is fetched once when the template loads
  (`RepeaterComponent`), keyed by template element id. `resolveSettings` keeps the template
  id alongside the clone id (`settings.id + '_' + itemKey`); the context passed to
  `initRepeaterGauge` carries that template id, so component clones follow the template
  decision. For cloned plain-SVG nodes the repeater applies the same decision to the cloned
  root element (`<templateId>_<key>`) after cloning. Editor mode (`isview` false) never
  fetches or applies.
- **Editor canvas:** no fetch, no application — elements render as designed; only the
  binding field is editable (§1).

## 5. Flows

**View open (bound, PostgreSQL):** resolve view → fetch map (one grouped query per function,
identity from session) → create the shown elements, remove the others (amended 2026‑12‑14)
→ bind tags/actions of the created elements.
**SQLite:** fetch short-circuits server-side (`evaluated: false`), static Hide applies.
**Function error:** server logs, answers evaluated-empty; bound elements stay hidden; other
elements and the view work normally.
**User switch / reconnect:** the socket session is re-established and views re-open through
the existing flows, so the map is re-fetched with the new identity; no live push channel.

## 6. Tests

Server (new `test/api/elementVisibility.test.js`, PostgreSQL-gated legs like the contract
integration setup in `projectStorageContract.test.js`; SQLite legs run everywhere):

- a real function created in a scratch schema (`CREATE FUNCTION …` returning per-user/
  per-element answers, incl. a `NULL` case) via the gated PostgreSQL fixture: per-user maps
  for two identities, admin/guest identity derivation, batching across elements of one
  function, two functions in one view;
- fail-closed: throwing function and invalid function name → `evaluated: true`, empty map,
  elements unresolved; SQLite → `evaluated: false`;
- project access: user without permission on the requested project → 403, no map;
- the client cannot choose the function: bindings come from the stored view (a view saved
  without bindings answers `{}` even if the client asks).
- Backend contract cases in the same file through `prjstorage.evalElementVisibility`
  (identifier validation: `fn; DROP…`/quoted/three-part names rejected).

Client (`client/test/element-visibility.test.cjs`, transpile-harness style of the existing
suites): the pure decision helper — bound+true shows, bound+false/missing hides,
bound+SQLite falls back to static hide, unbound untouched, panel-prefix and repeater-template
id resolution.

Existing suites (editor, fuxa-view, repeater, permissions) must pass unchanged; the client
production build is rebuilt and committed separately (“Build” commit) per repo convention.

## 7. Docs

- `docs/Settings.md`: short section under Project storage — binding an element to a database
  function, the function contract (`data-model.md` summary + example SQL), PostgreSQL-only,
  fail-closed behaviour.
- `docs/storage-schema.md`: one paragraph — the function object lives in the schema, is not
  created/migrated by FUXA-B, and is called read-only per view load.
- `CHANGELOG.md` Unreleased → Added. No settings change (the binding is per-element project
  data; the timeout is a fixed backend constant, documented in interface.md).
