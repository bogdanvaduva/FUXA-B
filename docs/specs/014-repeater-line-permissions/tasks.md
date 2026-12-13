# Tasks 014

| Task | Content | Acceptance |
|---|---|---|
| TASK‑1401 | Server: gate `GET /api/daq/sql/repeater` on the line's `permission`/`permissionRoles` via `runtime.checkPermission` (403 when not enabled). Tests in `repeaterProjectDb.test.js` (groups bit, allowed/denied, unconfigured line unchanged) | **Given** a protected line, **when** called without the group, **then** 403 (AC‑1, AC‑2) |
| TASK‑1402 | Client: `RepeaterDataLine.permission/permissionRoles`; line dialog Access button (shared permission dialog, DB lines only) + copy‑back on edit; i18n keys | **Then** the editor round‑trips a line permission (code‑level; interactive check pending sign‑in as usual) |
| TASK‑1403 | Docs (HowTo‑Repeater, known limitations, CHANGELOG) + gates + production build | **Then** suites at baseline (AC‑4) |
| TASK‑1404 | Gateway sys functions: register the device-backed subset in the agent's script runner (`$getTag`/`$setTag`/`$getTagId`/`$getDevice`/`$enableDevice`/`$getDeviceProperty`/`$setDeviceProperty`); test with a `$getTag`/`$setTag` scale script through the proxy | **Given** such a script, **then** AC‑5 |
