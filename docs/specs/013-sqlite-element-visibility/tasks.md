# Tasks 013

| Task | Content | Acceptance |
|---|---|---|
| TASK‑1301 | SQLite backend `evalElementVisibility`: default‑function detection, table lookup with the documented grant/deny semantics, missing‑table fail‑closed, custom names not‑evaluated. Tests in `test/api/elementVisibility.test.js` (SQLite table via the temp project DB) | **Given** the docs example rows, **when** alice/bob/admin evaluate, **then** AC‑1/AC‑2/AC‑3 hold |
| TASK‑1302 | Docs: Settings.md (SQLite paragraph + CREATE TABLE variant), `storage/interface.md`, `docs/index.md` known limitations, CHANGELOG; full server suite | **Then** suites green and the limitation text matches the code (AC‑4) |
