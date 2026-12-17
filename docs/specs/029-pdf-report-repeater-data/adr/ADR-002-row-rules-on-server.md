# ADR-002 — The row rules copied to the server, held equal by a test

Status: Accepted 2026-12-17

## Context

The rules that turn rows into chart series (a time column read as seconds, milliseconds or local
`YYYY-MM-DD HH:MM:SS`; numeric text as numbers; the series pivot and its labels; colors; y-axis 1–4; the count of
rows left out) are in the client's `_helpers/report-rows.ts`. The PDF is drawn on the server, in CommonJS, which
has no build step for client TypeScript (only `api/reports` is compiled).

## Decision

A server module `runtime/project/report-chart-rows.js` with the same rules (`toChartSeries`), no dependencies.
`client/test` runs the client's `toChartData` and the server's `toChartSeries` on the same fixtures (times in
every accepted form, bad values, a series column, colors) and compares the series and points; the files name
each other ("change both"), as `report-params.js` and `substituteUrl` do.

## Alternatives

- **Compile the TypeScript helper for the server**: a new build step for one file. Rejected.
- **Draw the PDF chart in the browser**: reports run on a schedule with no browser. Rejected.

## Consequences

Two copies to keep equal; the parity test fails when they differ.
