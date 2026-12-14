# Tasks 015

## TASK-001 Server filter of the navigation rows
`server/runtime/project/navigation-rows.js` (`filterRows`, `isNavigationLine`), `runtime.project.getLayout()`,
used by `GET /api/daq/sql/repeater` with `runtime.checkPermission(permission, context).enabled`.

1. **Given** rows with permission columns (all aliases). **When** filtered for a requester. **Then** the rows the requester may not open are dropped, order kept. (AC‑1, AC‑2)
2. **Given** a dropped parent row. **Then** its descendants are dropped; cycles and orphans keep working. (AC‑3)
3. **Given** the endpoint and a layout. **When** the line is / is not the navigation line. **Then** the rows are filtered / all answered. (AC‑1, AC‑4)

## TASK-002 Docs
HowTo-Repeater, `docs/index.md` known limitations, CHANGELOG, AGENTS notes.
