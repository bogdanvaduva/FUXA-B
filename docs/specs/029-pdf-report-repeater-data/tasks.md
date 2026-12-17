# Tasks 029 — Repeater data in PDF reports

Status: Approved 2026-12-17 with the design (implementation and verify approved by the project owner). Design:
[design.md](design.md).

## TASK-001 One line loader (ADR-001, design §1.1–1.2)
1. **Given** a DB line with `@from_ms`, `@to_ms`, `@site` in its SQL. **When** `repeaterRows.load` runs with a period and item. **Then** the SQL is compiled to bound parameters with those values, wrapped with `maxRows + 1`, and run with the time limit; more rows than `maxRows` → `cut: true` and `maxRows` rows.
2. **Given** a runner error with code `timeout`, another SQL error, a URL load error, or no loadable line. **Then** `load` rejects with `timeout`, `query_error`, `load_error`, `not_found`.
3. **Given** a "FUXA Project DB" line and `serverProject(runtime)`. **Then** the tables come from the project without credentials.
4. **Given** the existing Repeater route tests. **Then** they pass unchanged with the route calling the module.

## TASK-002 Row rules on the server (ADR-002, design §1.3)
1. **Given** rows with times in seconds, milliseconds, ISO text, local `YYYY-MM-DD HH:MM:SS` text and `Date`. **Then** `toChartSeries` gives their milliseconds; rows without time or without any number are counted in `skipped`.
2. **Given** a series column. **Then** one series per value (× value column) in row order, colors as the client.
3. **Given** the same fixtures. **When** the client's `toChartData` and the server's `toChartSeries` run. **Then** series and points are equal (client `x` × 1000).

## TASK-003 Report charts from Repeater data (ADR-003, ADR-004, design §1.4–1.6, §3)
1. **Given** a report chart item whose definition (current, by id) has a source, and range `week`. **When** the report runs. **Then** the line is loaded with `from` = Monday 00:00 of last week and `to` = this Monday 00:00, and the PDF holds the chart image.
2. **Given** range `none`. **Then** the period is the 24 hours before the run.
3. **Given** a definition changed after the report was saved. **Then** the report uses the changed definition.
4. **Given** a load timeout, a failing SQL, a cut, skipped rows, no rows, a missing definition or line, no image plugin. **Then** the PDF is produced with the matching note under the chart, translated (`ro`), English otherwise.
5. **Given** a tag chart with a placeholder line `@PR`. **Then** the placeholder is not queried, a note says so, and the other lines are queried as before.
6. **Given** a tag chart without placeholders. **Then** `getNodesValues` and the image configuration are exactly as before.
7. **Given** a source layout. **Then** the image configuration has one dataset per series with its y-axis id, one y-axis per used number (1, 3 left; 2, 4 right), the period as x min/max, unit `hour` up to 2 days else `day`.

## TASK-004 Preview in the report editor (design §1.7, §2)
1. **Given** `generateImage` with `notes=1`. **Then** it answers `{ image, notes }` with real rows for a source chart; without `notes=1` the base64 text as before.
2. **Given** the report editor. **Then** the preview shows the image and the notes; the cache key includes the range.
3. **Given** a scheduling change. **Then** chart items take the new range (as tables and alarms) and the preview reloads.
4. **Given** a definition with a source in the chart item dialog. **Then** the hint names the data set and the line.

## TASK-005 Docs (FR-11, design §5)
How-to section with the tank sample as a weekly report, Repeater pointer, Code-Architecture, Known limitations, CHANGELOG, spec 028 note, AGENTS.md notes and baselines.
