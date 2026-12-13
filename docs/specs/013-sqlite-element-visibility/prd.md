# PRD 013 — Element visibility by database function on SQLite

## Problem

Spec 008 evaluates visibility bindings through a user-defined PostgreSQL
function. On the default SQLite storage the binding is ignored
(`evaluated: false`) and the static Hide flag applies, so projects on SQLite
cannot use the feature at all — even though the documented default contract
is a simple table (`fuxa_element_visibility`: project, view, element, optional
user/role, visible) whose logic is portable.

## Requirements

- **FR‑1 Default contract on SQLite.** When every binding of a view names the
  default function (`fuxa_element_visible`, optionally schema‑qualified or
  quoted), the SQLite backend evaluates the bindings itself from the
  `fuxa_element_visibility` table in the project store, with exactly the
  documented semantics: administrators (`groups = -1`) always see; otherwise
  visible only with a matching grant row and no matching deny row (deny
  wins); username `''` = any user, role `''` = any roles; no grant = hidden.
  The identity comes from the session as on PostgreSQL (guest defaults).
- **FR‑2 Custom functions stay PostgreSQL‑only.** A view binding any other
  function name makes the whole evaluation `not-evaluated` on SQLite,
  preserving today's behavior exactly (static Hide applies).
- **FR‑3 Missing table fails closed.** With the default function bound but no
  `fuxa_element_visibility` table, the result is `evaluated: true` with every
  bound element hidden (the authenticated equivalent of a missing PostgreSQL
  function in 008), and the failure is logged.
- **FR‑4 Docs.** Settings.md, storage schema/interface notes, known
  limitations and CHANGELOG updated; PostgreSQL behavior unchanged.

## Acceptance criteria

- **AC‑1** Given the default table with grant/deny rows (docs examples),
  **when** evaluated on SQLite, **then** alice (role grant) sees the pump,
  bob's deny hides it from him, alice sees her user‑grant gauge, others don't,
  and an admin (`groups = -1`) sees everything.
- **AC‑2** Given a binding with a custom function name on SQLite, **then**
  the result is `evaluated: false` (unchanged legacy behavior).
- **AC‑3** Given the default function bound but no table, **then** the result
  is `evaluated: true` with all bound elements hidden.
- **AC‑4** Full server suite green (existing spec‑008 tests unchanged,
  including the SQLite not‑evaluated case for custom functions).
