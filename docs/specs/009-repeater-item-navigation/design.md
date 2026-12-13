# Design 009 — Repeater item navigation

## 1. Runtime resolution (`repeater.component.ts`)

In `bindItemEvents` the events are already cloned with the item placeholders:

```ts
const placeholderValues = this.getPlaceholderValues(context.items?.[itemRoot.getAttribute('data-repeater-item')]);
const itemEvents = events.map(ev => ({ ...ev, actoptions: { ...ev.actoptions, placeholderValues } }));
```

Add the destination resolution to the same map, via a pure helper:

```ts
/** actions whose actparam is a view destination (opened view/dialog/card/window/panel) */
static navigationActions = [
    Utils.getEnumKey(GaugeEventActionType, GaugeEventActionType.onpage),
    Utils.getEnumKey(GaugeEventActionType, GaugeEventActionType.onwindow),
    Utils.getEnumKey(GaugeEventActionType, GaugeEventActionType.ondialog),
    Utils.getEnumKey(GaugeEventActionType, GaugeEventActionType.oncard),
    Utils.getEnumKey(GaugeEventActionType, GaugeEventActionType.onViewToPanel),
];

/**
 * A navigation destination of exactly '@field' (Repeater template) is resolved from the
 * clicked item's field: the opened view is the one named by that field (id or name, as a
 * fixed destination). Anything else is returned unchanged.
 */
static resolveNavigationParam(action: string, actparam: any, placeholderValues: { [p: string]: any }): any {
    if (!RepeaterComponent.navigationActions.includes(action)) {
        return actparam;
    }
    if (typeof actparam === 'string' && actparam.startsWith('@') && placeholderValues?.hasOwnProperty(actparam)) {
        const value = placeholderValues[actparam];
        if (value !== null && value !== undefined && String(value).trim() !== '') {
            return String(value);
        }
    }
    return actparam;
}
```

`bindItemEvents` map becomes:

```ts
const itemEvents = events.map(ev => ({
    ...ev,
    actparam: this.resolveNavigationParam(ev.action, ev.actparam, placeholderValues),
    actoptions: { ...ev.actoptions, placeholderValues }
}));
```

(`this` in the delegated handler is the class — the existing code already calls
`this.getPlaceholderValues` there. Enum keys computed where the other
`Utils.getEnumKey(GaugeEventActionType, …)` lookups happen, i.e. module/class level or inside
the handler next to `runScriptAction`; follow the surrounding code.)

Behavior notes:

- Missing/empty field → `@field` reaches `getView` → no view → no-op (FR-3, AC-3).
- Non-navigation actions (set value, toggle, iframe, tab, monitor, script) untouched (AC-4).
- `variablesMapping` in `actoptions` applies to whichever view opens, as today; with an
  `@field` destination the mapping editor has no fixed view to map against (design §2), so in
  practice mappings are configured for fixed destinations.

## 2. Editor (`flex-event.component.html/.ts`)

Both destination blocks (panel branch and normal branch) currently render
`<mat-select [(value)]="item.actparam">` over the views. Change each to:

```html
<mat-select *ngIf="!item.actparam?.startsWith('@')" [(value)]="item.actparam">
    <mat-option *ngFor="let v of views; index as i" [value]="v.id">{{v.name}}</mat-option>
</mat-select>
<input *ngIf="item.actparam?.startsWith('@')" [(ngModel)]="item.actparam" ...>
<button *ngIf="!item.actparam?.startsWith('@')" (click)="item.actparam = '@'">
    {{ 'gauges.property-event-destination-item-field' | translate }}
</button>
```

- `@`-destinations display as an editable text input (placeholder `@view`); the button switches
  a fixed destination into `@field` mode (starts as `@`, to be completed). Switching the action
  type still clears `actparam` (existing `(change)`), and the `@`-input has no way back to the
  list except clearing the text — acceptable for templates; clearing the input returns to the
  select. (If `@` alone remains, it is an inert destination.)
- New i18n key `gauges.property-event-destination-item-field` in `en.json` ("@field of the
  Repeater item"), e.g. `item field (@view)`.
- The variables-mapping editor receives `getView(item.actparam)` = undefined for `@…`, as it
  already does for an empty destination — no change needed there.

## 3. Test (`client/test/repeater-item-navigation.test.cjs`)

Load `RepeaterComponent` with stubbed imports (pattern of `element-visibility.test.cjs`:
transpile with the `typescript` package, `require` stubbed). Cases for
`resolveNavigationParam`:

- onpage + `@view` + `{ '@view': 'Bazine' }` → `'Bazine'`; same for onwindow/ondialog/oncard/
  onViewToPanel.
- Fixed destination (`'v_123'`) with any placeholders → unchanged.
- `@view` with missing key, `null`, `''`, `'  '` → unchanged (`'@view'`).
- Non-navigation action (onSetValue key) with `@view` → unchanged.
- Non-string actparam → unchanged.
- Also assert the helper's action list contains exactly the five navigation keys.

## 4. Project build (one-off data, running instance)

Target: the running server's active project `default` in the PostgreSQL store (schema from
`mysettings.storage`), applied as external-instance writes + `pg_notify('fuxa_project', …)`
so the running server reloads through its LISTEN path — no restart, no editor session needed.
Order inside one transaction:

1. Menu table (data-model.md) + `GRANT SELECT … TO <reader user>` (reader from
   `storage.postgres.reader`); the reader must stay unable to read the project tables
   (`queryAsReader` refuses otherwise).
2. Append the `MainMenu` Repeater data to `general[name='repeaters']`: one DB line
   `daq: '@project-pg'`, `sql: SELECT label, view FROM fuxa.fuxa_menu ORDER BY ord`
   (schema-qualified like the project's existing `fuxa.vw_devices` lines).
3. Insert view `MenuEntry` (template): one `svg-ext-html_button` item, `text: '@label'`,
   `variableId: '@label'`, click event `{ action: 'onpage', actparam: '@view' }`, svgcontent
   copied from the project's existing button-template shape (`Tags` view).
4. Insert view `MainMenu` (host): one `svg-ext-own_ctrl-repeat` item with
   `property: { repeaterData: <MainMenu id>, view: <MenuEntry id>, layout: row/wrap }`,
   svgcontent in the same shape as `MainView`'s Repeaters. `MainView` itself is not modified.
5. Append `{ text: 'Meniu', view: <MainMenu id>, permission: 0, children: [] }` to
   `general[name='layout'].navigation.items` (skip if already present).
6. `SELECT pg_notify('fuxa_project', '{"origin":"menu-build-009","schema":"<schema>","tables":["views","general"],"projects":[1]}')`
   — the server reloads the project (views + general) without restart.

Verification: run the line SQL as the reader login; `GET /api/daq/sql/repeater` for the new
line; open `MainMenu` in the browser, check the entries render and a click changes the shown
view to the row's `view`. Note for the user: an editor session open on this project must
reload before saving (its copy of `general`/`views` is now stale; the rev check answers 409
instead of overwriting).

Rollback: delete the two views, remove the `MainMenu` data set and the navigation item,
drop `fuxa_menu`, notify again.

## 5. Docs

- `HowTo-Repeater.md`: after the template-binding section — a navigation destination of
  exactly `@field` opens the view named by the item (menu pattern: DB line with a `view`
  column, template button `@label` → `@view`).
- `HowTo-Templates.md` §3: extend the "clicks pass the item on" bullet with the `@field`
  destination.
- `CHANGELOG.md` Unreleased → Added.
