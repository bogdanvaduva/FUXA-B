# Tasks 022

Design: [design.md](design.md). Status: **implemented and verified** 2026-12-15 (gate approved, see
[verify-report.md](verify-report.md)); implemented one task at a time.

| Task | Status | Commit |
|---|---|---|
| TASK-001 | Done | `71fa687f` |
| TASK-002 | Done | `e337438c` (+ `52f99d3e` Redis error) |
| TASK-003 | Done | `1d1dead6`, Build `8f6a86b8` |
| TASK-004 | Done | docs commit |

## TASK-001 Server settings module and start-up read (FR-2, FR-3, FR-4, FR-7)
`runtime/scale/settings.js` (`fromUser`, `validate`, `mergeSecrets`, `sanitizeScale`, `next`, `changes`);
`main.js` reads the three keys from `mysettings.json`; `utils.getSanitizedSettings` uses `sanitizeScale`.
- **Given** `mysettings.json` with `scale.role: 'front'` and `redis.url`, **when** read at start, **then**
  they win over `settings.js` and the other Redis fields keep their values.
- **Given** each invalid value of data-model §2, **then** `validate` reports its field and keeps the rest.
- **Given** a saved password and an empty requested one, **then** the saved one is kept; with
  `clearPassword`, it is removed; a password in the saved URL is kept as `password`.
- **Given** a Redis password, URL password, Sentinel password, **then** the sanitized copy has none of them.
- **Given** a changed role and window, **then** `changes` lists the role only.

## TASK-002 Routes `/api/scale/settings`, `/api/scale/test-redis`, `/api/settings` guard (FR-4–FR-10)
- **Given** an admin, **when** GET, **then** settings (sanitized), running, next, env, storage type,
  restart flag (AC-3, AC-4).
- **Given** a valid POST, **then** the file holds the keys, other keys of the file are kept, the window
  applies at once, a role change answers `restartRequired` (AC-1, AC-5).
- **Given** invalid values, **then** 400 with errors and an unchanged file (AC-2).
- **Given** test-redis with an empty password, **then** the ping gets the saved one; success `{ ok, ms }`,
  failure 502 without the password (AC-6).
- **Given** a non-admin, **then** 401 on the three routes (AC-7).
- **Given** saved scaling keys, **when** `POST /api/settings` with other `scale` values, **then** the file
  keeps the saved ones; public `GET /api/settings` has no `scale`, admin copy no password (AC-3, AC-8).

## TASK-003 Client tab (FR-1, FR-3, FR-5–FR-8)
`_helpers/scale-settings.ts`, `_services/scale-settings.service.ts`, the Scaling tab in
`AppSettingsComponent`, `en.json` keys; `client/test/scale-settings.test.cjs`.
- **Given** the server settings, **when** mapped to the form and back, **then** the same values, the
  password only when typed, Sentinels parsed from `host:port` text.
- **Given** an out-of-range field, **then** `checkForm` reports it like the server.
- **Given** a running server, **when** the tab is opened, changed, tested and saved in Chromium, **then**
  the file changes, *restart needed* shows, and there are no console errors.

## TASK-004 Docs and verification (AC-9)
`docs/HowTo-Scaling.md`, `docs/Settings.md`, `docs/index.md` (Known limitations), `CHANGELOG.md`,
`AGENTS.md`, `verify-report.md`; suites, lint, build.
