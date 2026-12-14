# ADR-003: One outcome per binding: unknown names on SQLite are not evaluated, failures stay with their name

Status: Accepted 2026-12-14. Amends ADR-003 of spec 008 (fail closed, SQLite).

## Context
The visibility answer has one `evaluated` flag for the whole view. Spec 013 used it to ignore a whole view on SQLite when any binding named a custom function. With views, one view can mix bindings that SQLite evaluates and bindings it can't (PRD open question 1). On PostgreSQL one failing function hides every bound element of the view.

## Decision
* The answer becomes `{ evaluated, visibility: { id: bool }, notEvaluated: [id] }`. `notEvaluated` lists the elements whose binding names nothing that exists on SQLite; they follow the static Hide flag, and the server logs a warning once per name and project store. `evaluated` is `true` whenever the store evaluates bindings.
* On PostgreSQL each distinct name runs inside a SAVEPOINT of the read-only transaction. A failing name (missing, wrong columns, error, timeout) hides only its own elements and is logged; the other names are still decided. On SQLite each name is read on its own, with the same rule.
* The client checks `notEvaluated` before the decision map, wherever it applies decisions (view elements, panels, Repeater clones).

## Consequences
* A stale or misspelt binding on SQLite behaves as before this feature, which keeps SQLite projects that came from PostgreSQL unchanged.
* On PostgreSQL a missing name is still fail-closed, as today.
* A statement timeout cancels only its statement: the transaction goes back to the savepoint and the next names are still decided. Each name has its own 5 s limit, so a view with several slow names takes longer to load.
