# PRD 029 — Repeater data in PDF reports

Status: Approved 2026-12-17 by the project owner ("approved with the proposals, go ahead with the plan"), with
the proposals of Q-1 to Q-4 as written. AC-7 and AC-10 corrected with the plan (approved 2026-12-17). FR-10 amended and FR-12 / AC-12 added on
2026-12-17 (the chart plugin did not work on Node 22; owner's choice "Upgrade in spec 029"). Request: "add Repeater data support to PDF reports", after a
report chart with a Repeater data source came out empty. Follow-up of spec 028 (non-goal and Q-5 there: "Should
the scheduled PDF Reports get these charts next?").

## Problem

Spec 028 lets a **Line charts** definition draw the rows of a Repeater data line instead of tags (for example
the average, minimum and maximum per hour of a tag, computed by the database). On a view this works. A **PDF
report** (Design → Reports) can show the same definition as a chart item, but the report only knows tag lines:
it reads the history of each line's tag. A definition that uses Repeater data has no tag lines, so its chart in
the PDF is **empty**, with no message. The same happens to a definition with placeholder lines (`@PR`): a report
has no Repeater item or opened-for device to replace them with.

So the figures an engineer computes for a view can't be sent as a daily, weekly or monthly PDF, which is the
usual way such reports reach people who don't open the app.

## Users

- **Engineer** who builds the report in the editor.
- **Reader** who receives the PDF (by mail or from the reports list) and never opens the app.

## Goals

- A report chart whose definition uses Repeater data draws the line's rows for the **period of the report**.
- The engineer sees in the editor what the PDF will draw, before the report runs.
- A report chart that can't draw says so **in the PDF**, instead of an empty chart.

## Non-goals

- Bar and pie graphs in PDF reports (the report has no graph item today). A later spec may add one.
- Placeholder tag lines (`@PR`) in reports: a report has no item to take the tag from. Covered only by FR-7 (the
  PDF says why the line is missing).
- New report periods. The report keeps its periods (none, previous day, previous week, previous month).
- Repeater data in report **tables**.

## Functional requirements

- **FR-1 Rows in the PDF.** A chart item whose definition uses Repeater data draws, in the PDF, the rows of that
  definition's line, with the definition's column mapping (time column, value columns with label, color and
  y-axis, optional series column), the same way the chart control draws them on a view.
- **FR-2 Report period.** The line receives the report item's period as its period parameters (`@from`, `@to`,
  `@from_ms`, `@to_ms`): previous day, previous week or previous month, computed when the report runs, the same
  dates the item already uses for tag lines. The time axis of the chart spans that period.
- **FR-3 Current definition.** The report uses the definition as it is in the project when the report runs (data
  set, line, columns), not a copy kept from when the report was edited, so changing the definition or its line's
  SQL changes the next PDF. A definition that no longer exists is reported as in FR-7.
- **FR-4 Item parameters.** A report has no Repeater item: item parameters of the line (`@site`, `@device`) have
  no value, as on an ordinary view (the line can give defaults, e.g. `coalesce(@device, 'Tank1')`).
- **FR-5 Permissions.** The report runs as the server, not as a user. The line's access groups (spec 014) apply
  to **who may put the line in a report**: only an engineer who may read the line can choose its definition in a
  report item (Q-1).
- **FR-6 Limits.** A load in a report has the same row and time limits as on a view (**Rows per load**, **Time
  per load**). Rows left out, a cut and a failed load are handled as in FR-7.
- **FR-7 Messages in the PDF.** Under a chart item the PDF prints one short line when: the load failed (with the
  reason, e.g. timeout), the data was cut at the row limit, rows were left out (not a time / not a number), the
  period has no rows, the definition or the line no longer exists, or a placeholder line has no tag. A chart
  that drew everything prints nothing extra.
- **FR-8 Preview in the editor.** The report editor's chart preview of such a definition draws the real rows of
  the line for the item's period, like the PDF.
- **FR-9 Several servers.** With project runtimes, horizontal scaling or HA, the report reads the line of the
  project it belongs to, on the server that runs the report, as Repeater rows do on a view (spec 028 FR-11).
- **FR-10 Compatibility.** Reports with tag-line charts, tables, alarms and text produce the same PDF as before.
  A report saved before this change needs no edit. *Amended 2026-12-17 (FR-12):* a tag-line chart draws the same
  lines, labels, colors and fill over the item's period; its image comes from the upgraded plugin, so it looks
  like a chart.js 4 chart.
- **FR-11 Docs.** The reports how-to explains Repeater data charts in reports with the sample of the chart how-to
  (tank level per hour) sent as a weekly PDF; CHANGELOG, Known limitations and the spec 028 non-goal updated.

- **FR-12 The chart plugin works on Node 22** (amendment 2026-12-17, owner's choice "Upgrade in spec 029"). The
  plugin **Chart image for Report** installs and draws on the supported Node version (22) on Windows and Linux
  without build tools, also with an npm that asks to approve install scripts. A server with the old plugin
  installed offers it as an **update** on the Plugins page; until updated, a report chart prints a note asking for
  it instead of failing.

## Acceptance criteria

- **AC-1** A report with a chart item on a definition with Repeater data (line `hour, avg_level, min_level,
  max_level`) and period *previous week*: the PDF chart has three series with the definition's labels and colors,
  over the 7 days of the previous week.
- **AC-2** The SQL of the line receives `@from_ms` / `@to_ms` equal to the start and end of the item's period
  (previous day, week, month), as bound values.
- **AC-3** A definition with a series column draws one series per distinct value.
- **AC-4** After the definition's line or columns change, the next report uses the new ones without editing the
  report.
- **AC-5** A line whose SQL fails, times out, returns no rows, is cut at the row limit, or no longer exists: the PDF
  has the chart item (or an empty chart frame) and the message line of FR-7; the rest of the report is produced.
- **AC-6** A definition with a placeholder line (`@PR`): the PDF says the line has no tag; its other lines are
  drawn.
- **AC-7** Only an administrator can save a report with such a chart (existing check); an administrator is
  offered every chart definition, Repeater data included (Q-1; corrected with the plan, approved 2026-12-17).
- **AC-8** The report editor's preview of AC-1's item shows the rows of the line.
- **AC-9** Reports without Repeater data produce the same PDF content as before (existing report tests pass).
- **AC-10** The report reads the lines and storages of the open project, on the active server (reports run only
  for the open project; corrected with the plan, approved 2026-12-17).
- **AC-11** Docs of FR-11 exist; server and client suites pass at their baselines plus the new tests.

- **AC-12** On Node 22 (Windows, npm 12) the Plugins page installs the chart plugin and a report draws its charts;
  with the old plugin installed the page shows **Update** for it, the update installs both packages, and before
  the update a report chart prints the note "update the plugin".

## Open questions (for approval)

- **Q-1 Who may use a line in a report.** The PDF reaches people who may not be in the line's groups.
  Proposal: only an engineer who may read the line can choose it (FR-5); the PDF goes to whoever the report's
  receivers are, as today for tag history. Alternative: allow only lines with no access groups.
- **Q-2 Copy kept in the report.** Today a report item keeps a copy of the chart definition. Proposal: for Repeater
  data use the current definition by id (FR-3), and keep the copy for tag lines as today (no change for
  existing reports). Alternative: use the current definition for every chart item (tag lines too).
- **Q-3 Period "none".** For the period *none* the report uses "now" as start and end, which gives no rows.
  Proposal: treat *none* as the last 24 hours for Repeater data. Alternative: leave it (FR-7 prints "no rows").
- **Q-4 Bar graph item.** Proposal: not now (non-goal); a later spec adds a bar graph item to reports, with tag and
  Repeater data.
