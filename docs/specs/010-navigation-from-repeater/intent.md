# Intent 010 — Navigation side menu fed from a Repeater data set

## Why

The layout navigation side menu items are today a static list edited per project
(`layout.navigation.items`). For projects whose menu mirrors plant structure or
access rights that already live in a database, maintaining that list by hand in
the editor duplicates the data and drifts from it.

Spec 009 made each row of a Repeater able to open its own view, and a menu was
built as a *view* hosting a Repeater. That was the wrong place: the user wants
the **layout navigation itself** (the side menu every view shares) to be fed
from a Repeater data set, with each data row becoming a navigation item that
carries the same options a static navigation item has (text, target view or
link, icon, image, permission/roles, children).

## Who

Project integrators who already maintain menu data in the project database
(e.g. the `fuxa_menu` table built for spec 009 on the running instance).

## Outcome

Selecting a Repeater data set in Layout → Navigation makes the runtime side
menu render one navigation item per data row, with the full `NaviItem` option
set mapped from row columns. No Repeater control or host view is needed in the
views.

## Non-goals

- No live refresh/push of menu changes (the data set is fetched when the layout
  is applied, like the Repeater control fetch on view load; a project reload
  refetches).
- No server-side permission filtering of DB rows (spec 008-style DB function
  evaluation is a separate concern); DB items are filtered client-side with
  the same permission check the static items receive on the server.
- No nested subtree rendering beyond the existing two levels (parent rows +
  children), which is what the sidenav template renders today.
