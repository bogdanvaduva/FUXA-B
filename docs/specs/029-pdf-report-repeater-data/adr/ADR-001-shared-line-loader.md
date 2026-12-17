# ADR-001 — One line loader for the rows route and the reports

Status: Accepted 2026-12-17

## Context

Spec 028 loads the rows of a Repeater line only inside `POST /api/daq/repeater/rows`: the dialect, the limits,
the parameter compile and row-cap wrap, the SQL runners, the URL loader. Some of it reads the request (the
"FUXA Project DB" lines read the project as the requester may see it). A PDF report runs in a job, with no
request, and must load the same rows with the same limits and the same parameter safety.

## Decision

Move the loading into `server/runtime/project/repeater-rows.js`: `load(line, { from, to, item }, { requester })`.
`requester` is `{ userId, permission }` for the route, or absent for the server. The route keeps the lookup, the
access check and the navigation filter, then calls the module. A report calls it without a requester: a
"FUXA Project DB" line then reads the project sanitized as for an administrator (credentials removed, as the
route does for every reader).

## Alternatives

- **The report calls the route over HTTP** with an API key: needs a key and a loopback call, and the server
  would talk to itself. Rejected.
- **A second copy of the loading in `report.js`**: two places for the parameter safety and the limits. Rejected.

## Consequences

- One place for limits, binding and errors; the route's answers don't change (its tests stay as they are).
- Test dependency maps of `api/daq` gain `../../runtime/project/repeater-rows` (or the module is required by
  path the maps already allow; decided in the design).
