# ADR-003 — Current definition for Repeater data, the copy for tags

Status: Accepted 2026-12-17 (PRD Q-2, approved proposal)

## Context

A report chart item keeps a copy of the chart definition made when the report was edited. For tag lines this is
how reports work today. For Repeater data the copy would keep an old data set, line or column mapping after the
definition changed, and the report would silently draw something else than the views.

## Decision

When a report runs (and in the preview), the chart item looks up the project's chart definition with the id of
its copy. If that definition has a Repeater data `source`, the report uses the definition (source and name). If
it has none, the report uses the item's copy exactly as today. If the copy had a source but the definition is
gone, the PDF prints "chart definition not found" (ADR-004).

## Alternatives

- **The current definition for every chart** (tag lines too): changes existing reports. Rejected (FR-10).
- **Refresh the copy when a definition is saved**: touches reports whenever a chart is edited, and conflicts with
  editing together (spec 003). Rejected.

## Consequences

A definition switched from tags to Repeater data changes the next PDF of every report using it; switched back to
tags, the reports use their copy again, which may hold the tag lines from before. The reports how-to says so.
