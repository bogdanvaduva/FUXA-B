# Intent 008: Element visibility checked by a database function

## Why

FUXA-B decides element visibility only inside the client: a static Hide flag set in the editor,
or hide/show actions bound to a tag value (and only for the element types that implement them).
There is no way to say "show this element only when *this user* may see it according to the
data in the projects database" — e.g. per-user entitlements, shift schedules or machine
assignments kept in PostgreSQL tables and exposed as a user-defined SQL function. Permissions
by group/role exist on some controls, but they cannot express database-driven rules, and they
don't cover every element type.

## Who

- The **integrator** who designs the views: per element, choose that its visibility is decided
  by a database function (the function itself is theirs, in the PostgreSQL database).
- The **signed-in view user**: sees each element only when the function, called with their
  identity, says so.

## Outcome

Every element displayed in a view — plain SVG shapes and HTML controls alike — can carry a
visibility binding to a PostgreSQL user-defined function in the project database. On view
load the server evaluates the function for the signed-in user and the client hides/shows each
bound element accordingly, before anything is shown. Unbound elements behave as today
(static Hide flag, tag actions, permissions unchanged).

## Non-goals

- Writing the database function (it is external, provided by the integrator — "considered done").
- Live re-evaluation while a view stays open (evaluation happens on view load / reconnect).
- Databases other than PostgreSQL, and any direct database access from the browser.
- Replacing the existing Hide flag, tag hide/show actions or group/role permissions.
