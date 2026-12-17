# ADR-003 — A new POST endpoint for chart rows; the Repeater GET routes are unchanged

Status: Accepted 2026-12-17 (approved with the plan).

## Context

Repeater rows are read with `GET /api/daq/sql/repeater` (DB lines) and `GET /api/daq/url/repeater` (URL lines
loaded by the server). They answer a plain array, apply the line permission (spec 014) and the navigation filter
(spec 015, 019), and are used by the Repeater control, the layout menu and the map.

A chart load also needs parameters (period, item fields), the row cap and time limit, and an answer that says
whether the rows were cut.

Alternatives:

1. **Extend the GET routes** with query-string parameters and a new answer shape. The answer shape is used by
   three clients; changing it, or switching shape by a flag, risks them. Item values in a URL end up in logs.
2. **A new route for both line types.** `POST /api/daq/repeater/rows` with `{ repeater, line, params }`,
   answering `{ rows, count, cut }`.

## Decision

Option 2. The route finds the line in the **saved** project (never SQL or a URL from the request), applies the
same permission and navigation rules as the GET routes (moved into one shared helper, so the three routes cannot
drift apart), runs DB lines through the runners and server URL lines through `repeater-url.loadItems` with the
parameters and limits (ADR-002, ADR-004), and answers:

- `200 { rows, count, cut }` — `cut` true when the cap was reached;
- `403` — line permission (the chart shows "not allowed", no rows sent);
- `404` — no such line (also a line of another project, see the plan's AC-13 change);
- `400` — query error, `504` — time limit; the message is short, the full error goes to the server log.

A URL line loaded by the **browser** is not sent to the server, as today: the client substitutes the parameters
with the same rules and applies the cap.

## Consequences

- The Repeater, the layout menu and the map are untouched.
- The permission code of the three routes becomes one helper (a refactor covered by the existing tests of the
  GET routes).
- POST is used for a read so item values stay out of URLs and access logs; the route is idempotent.
