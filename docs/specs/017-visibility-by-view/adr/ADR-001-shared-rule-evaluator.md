# ADR-001: One evaluator for rule rows, shared by both stores

Status: Accepted 2026-12-14.

## Context
The default contract is evaluated twice today: by the integrator's PostgreSQL function, and by code inside the SQLite backend (spec 013). Spec 017 adds views as a source of rule rows on both stores, plus an optional `groups` column. Writing the matching rules once per backend would let them drift apart, and AC-2 requires the same decisions on both stores.

## Decision
The rules live in one pure module, `runtime/project/visibility-rules.js`: `decide(rows, identity, elementIds)` returns a decision per element. An administrator (`groups = -1`) sees everything. Otherwise an element is visible when a matching row has `visible` true and no matching row has it false. A row matches when `username` is empty or equal to the user's name, `role` is empty or one of the user's roles, and `groups` is absent, 0 or empty, or shares a bit with the user's groups (a user without groups matches only rows without groups). The backends only resolve the name and read the rows; the SQLite default table goes through the same function.

## Consequences
* The default table and any view behave the same on both stores.
* The PostgreSQL default contract is still the integrator's function. The docs give an updated body that reads `groups`; an old body ignores the column.
* The rules are tested without a database.
