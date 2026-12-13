# ADR-005: The views are open when only the editor is secured

Status: Accepted · Date: 2026-12-13 · PRD: FR-1, FR-2 · Amends: plan.md "Guests"

## Context
The plan closed restricted projects to guests in every security mode, `secureOnlyEditor` included. With
`secureOnlyEditor: true` the views have no sign-in, so a view of a restricted project (for example `default` with
`{groups: 255}` in a shared PostgreSQL store) showed the "no access" message and no values, while the editor showed
them. The owner's decision (2026-12-13): the views follow the server setting; with `secureOnlyEditor` they show the
data without a sign-in.

## Decision
The live channel treats the server as secured only when `secureEnabled` is on and `secureOnlyEditor` is off. With
`secureOnlyEditor` every browser is attached to the running project (or the requested one), whatever its project
permission. Writes already need no sign-in in this mode (`isSocketWriteAuthorized`).

## Alternatives considered
* **Open the sign-in dialog when a guest is refused:** rejected by the owner; the views must not need a sign-in.
* **Share the sign-in between the browser tabs:** a security trade-off, and the views would still need a sign-in.

## Consequences
* With `secureOnlyEditor`, a project permission no longer limits who sees the live values; it still limits the
  project list and the project API. Turn `secureOnlyEditor` off to restrict the views to the project's groups.
* Test: `test/integration/projectLiveUpdates.test.js` "with only the editor secured, a browser not signed in gets the
  live values of a restricted project".
