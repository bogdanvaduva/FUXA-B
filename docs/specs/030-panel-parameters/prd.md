# PRD 030 — Panel parameters (templates)

Status: approved for implementation by the project owner on 2026-12-17 ("create the specs artifacts and
then start implementing ... as general as it can ..."), then redirected the same day: "lets rewrite
everything for panel" (extend the Panel instead of a separate Template control, ADR-004).

## 1. Why

A bSCADA view is designed once and reused in many ways (Repeater, Panel, Target Device, variables mapping).
The Panel already embeds a view; it cannot hand it *named* values from several devices. With parameters, a
view becomes a **template**: designed with names only (`@p1`, `@label`), instantiated by a Panel that fills
each name with a tag of any device, a fixed value, or a field of the hosting view/Repeater item. An
engineer designs a "Tank card" once and drops one Panel per tank.

## 2. What

The **Panel** control gains template parameters:

* the content view is designed with **`@name` placeholders** only (never a tag; ADR-003);
* a **parameter** has a name and a binding: a **tag of any device** (each parameter can name a different
  device), a **static value**, or an **item field** (`@name` of the view that holds the Panel);
* values passed to the hosting view (a Repeater item, a view opened from an item or a map point) are
  **inherited** by the content view unless a parameter binds the same name;
* the legacy `variablesMapping` of a Panel keeps working and is read as parameters; the dialog converts it.

## 3. Functional requirements

| FR | Requirement |
|---|---|
| FR-1 | The Panel property dialog edits: name, view, target tag, scale mode (as today), "inherit the values of the view" (default on), a parameter table and the legacy variable mapping. |
| FR-2 | A parameter has a **name** (a placeholder of the content view, listed from the view; also typed) and a **binding**: a tag (picker over every device's tags), a static value, or an item field. |
| FR-3 | At runtime a gauge of the content view bound to `@name` is bound to the parameter's tag (live values, writes with the gauge's own settings); a text `@name` shows the parameter's value; an item field parameter takes the field's value. |
| FR-4 | Tags of several devices can be bound in one Panel: one parameter each. |
| FR-5 | Values of the hosting view (Repeater item fields, navigation) are passed into the content view when "inherit" is on; a parameter of the same name wins. |
| FR-6 | In the editor the Panel shows its label; without a view it never throws. |
| FR-7 | The parameters are saved with the view in the project (no new server storage). |
| FR-8 | A Panel inside a Repeater item, a card or another Panel works the same: it is an ordinary component gauge, and a Panel inside an item gets the item's fields. |
| FR-9 | The legacy mapping rows still bind their tags; the dialog can convert them to parameters. |
| FR-10 | The docs (HowTo-Templates, Code-Architecture where a module is added), CHANGELOG and Known limitations are updated. |
| FR-11 | A view can **declare** its interface: parameters (name, default value, required) in its properties. A Panel showing it lists them, adds a row with the default for each name not filled, marks the required ones and warns while one is empty. The declaration is a design-time help, not a runtime check. |
| FR-12 | The **template library** lists the views that declare parameters and inserts one: the next Panel drawn takes the chosen view and a parameter row per declared name with its default. No separate template storage. |

## 4. Non-goals

* A template library (save/list/insert named templates) and a server-side template store.
* Editing the content view from the Panel instance.
* Declaring the parameters on the view itself with defaults/required validation (next increment).
* Repeating the content view per data item (that is the Repeater).

## 5. Acceptance criteria

| AC | Given / When / Then |
|---|---|
| AC-1 | Given a Panel with view "Detail" (texts `@label`, gauges `@p1`, `@p2`) and parameters `@p1` → tag of device A, `@p2` → tag of device B, `@label` → "Tank 1"; when the view runs; then the `@p1`/`@p2` gauges show the live values of A and B and the text shows "Tank 1". |
| AC-2 | Given the same Panel inside a Repeater item `{ name: 'PMP_1' }` with no parameter for `@name`; when the item renders; then a text `@name` of the content view shows `PMP_1`. |
| AC-3 | Given an item field `@name` and a parameter `@name` → "fixed"; when the item renders; then the content view shows "fixed". |
| AC-4 | Given a Panel without a view; when the view loads; then no error is logged and nothing is drawn. |
| AC-5 | Given a parameter bound to a tag that no longer exists; when the view loads; then the gauge stays unbound (no exception) and the other parameters still work. |
| AC-6 | Given a Panel of an older project with mapping rows; when it loads; then its tags still bind and its texts get the mapped values (the rows read as parameters). |
| AC-7 | Given the change; when the client tests run; then the new tests pass and the existing ones still pass, and the server suite is unchanged (no server change). |
| AC-8 | Given the change; then HowTo-Templates, CHANGELOG (Unreleased), Known limitations and Code-Architecture mention the Panel parameters and their limits. |
| AC-9 | Given a view declaring `@p1` (default "0", required) and `@label`; when a Panel showing it opens its dialog; then the two parameters are listed (`@p1` marked required), `@p1` has a row with "0", and the warning shows while `@p1` has no target. |
| AC-10 | Given two views declaring parameters and one without; when **Insert a template** is pressed; then the two are listed with their parameters, and choosing one then drawing a Panel gives it that view and a row per declared name with its default. |
