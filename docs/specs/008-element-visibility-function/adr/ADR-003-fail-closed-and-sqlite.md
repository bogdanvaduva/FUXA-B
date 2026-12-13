# ADR-003: Fail closed until decided; SQLite ignores bindings

## Context

A bound element is an access decision (PRD FR-3): showing it before the answer arrives, or
when the answer could not be obtained, leaks exactly what the binding exists to protect.
At the same time the feature must not break SQLite installations or views that predate it.

## Decision

- **Pending = hidden.** The client creates bound elements hidden and reveals them only when
  the server's map contains `true` for the element. There is no flash of undecided elements.
- **Failure = hidden + logged.** A missing function, an invalid function name, a database
  error or a timeout leaves the bound elements hidden; the server logs the failure (once per
  evaluation). The view itself still loads.
- **A binding replaces the static Hide flag** for that element: the function's answer is the
  single authority, so designers don't reason about two overlapping switches. Elements
  without a binding keep today's behaviour exactly (static Hide, tag actions, permissions).
- **SQLite storage does not evaluate.** The facade method resolves "not evaluated" without
  touching any database; bound elements then follow the static Hide flag. The editor shows
  that a binding needs PostgreSQL. No function emulation in SQLite.

## Consequences

- Worst case of a broken function is elements staying hidden (visible symptom, logged),
  never confidential elements appearing.
- PostgreSQL is a hard requirement for the feature; the PRD states it (FR-5), and the
  client must distinguish "not evaluated (SQLite)" from "evaluated, hidden" — the endpoint
  signals this explicitly instead of returning an empty map for both.
- Repeater clones and panel copies resolve the template element's decision (they are the
  same designed element), so a clone can never become visible through a refreshed id.
