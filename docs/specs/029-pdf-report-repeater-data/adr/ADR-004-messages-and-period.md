# ADR-004 — Messages as text in the PDF; period *none* = last 24 hours

Status: Accepted 2026-12-17 (PRD FR-7, Q-3 approved proposal)

## Context

A chart in a PDF can't show a tooltip or a toolbar icon. The reader needs to know when the chart is incomplete
or empty for a reason (failed or timed-out load, cut at the row limit, rows left out, no rows, definition or line
gone, a placeholder line). The report period *none* is "now" to "now" today, which gives a Repeater line no rows.

## Decision

- Under the chart image the report adds a small text line per problem (pdfmake text, the item's font size − 2),
  in the report's language (server translations, English fallback). A chart that drew everything adds nothing.
  When the load failed, the image is still drawn (axes and legend, no points), so the layout of the report stays
  the same.
- The rest of the report is always produced: a failing chart item never fails the whole PDF.
- Period *none* for a Repeater data chart = the 24 hours before the report runs. Tag charts keep today's
  behaviour.
- Placeholder lines (`device` `@`) of a tag chart are skipped with the message "line '@PR' has no tag in a
  report"; the other lines are drawn.

## Alternatives

- **Fail the report** when a load fails: one slow query would stop a whole weekly PDF. Rejected.
- **Draw the message inside the image**: harder to read and to translate. Rejected.

## Consequences

The PDF can differ from the view (no tooltip, no period menu) but never hides a missing chart.
