To define the Layout for end users, open **Design > Layout** from the editor Setup rail (left sidebar).

![](images/setup-layout.png)

In **General** tab you can define:
- **Start View**, the first View (home) show by going to http://localhost:1881.
- **Zoom**, if enabled you can Zoom the View with the Mouse Scroll Wheel and move the View with the Mouse Left Button.
- **Dialog Mode of input field**, if enabled will be show a dialog by Input value control.
    - ![](images/fuxa-layout-input.gif)

- **Show Navigation**, setting to Show and Hide the Header bar and the navigation Menu
- Hide the development button to switch between Edit and Home.

  ![](images/fuxa-layout.png)


In **Navigation Side Menu** tab you can define the Menu items and diifferent style attributes.

![](images/fuxa-layout2.png)

#### Menu items from a Repeater data set

Instead of (only) the static list above, the side menu can be fed by a [Repeater](HowTo-Repeater.md)
data set — useful when the menu already lives in a database table:

- **Menu items from data**: select a Repeater data set (or **None (static list)** to keep the
  items edited in this tab). When a data set is selected, every row of its data line becomes one
  side-menu item at runtime.
- **Data line**: shown when the selected data set has more than one line; **First line** (the
  default) uses the first line of the set.

Each row carries the same options as a static menu item, mapped from row columns (matched
case-insensitively): the label (`text`, aliases `label`/`name`/`title`), the target `view` (a view
id, a view **name**, `[link]` or `[alarms]`), `link` for `[link]` targets, `icon`, `image`, the
access options (`permission` bitmask in group mode, `permissionRoles` in role mode), and submenus
either via a `parent` column holding the parent row's `id` or a nested `children` array. Row order
is preserved — put the ordering in the line's SQL `ORDER BY`. Items the signed-in user may not see
(failing the same permission check as static items) are hidden, children included. See
[Repeater §5](HowTo-Repeater.md) for the full column table and an example.

Notes:

- The editor preview in this tab always shows the **static** list; the data items appear only in
  the runtime side menu. The static list is kept as **fallback**: if the selected data set or its
  query cannot be loaded, the static items are shown instead (and the error is logged). A
  successful load replaces the static items, even with zero rows.
- The data is fetched when the layout is applied (project load), so save the project after
  changing a DB line's query — the server runs the SQL of the **saved** project.
- The data set can be any Repeater line type (DB, URL JSON/CSV), not only a DB line.

In **Header Navigation Bar** tab you can define if and how to show the Alarms notification items, and diifferent style attributes.

![](images/fuxa-layout3.png)