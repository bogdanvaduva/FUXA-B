# Verify report 023 — Server settings in the editor, responsive Settings dialog

Date: 2026-12-15. Gate: **green**, approved in advance by the project owner with the request ("make plan, spec,
task, implementation and verify. i approve them all").

## Test runs

| Run | Result |
|---|---|
| Server `npm test` with `FUXA_TEST_PG` and `FUXA_TEST_REDIS` (Windows, Node 22.23.3) | 2125 passing, 2 pending, 0 failing |
| `test/serverSettings` (module 8, API 8) | 16 passing |
| Client `node --test test/*.test.cjs` | 208 passing, 0 failing (`server-settings.test.cjs` 5 new) |
| ESLint on the changed TypeScript files | clean |
| Client build | OK, stamp 1.3.7-3523 = Build commit `9cc2d5bb` |
| Chromium (Playwright, test server on port 1891, final bundle) | 30 tab views (10 tabs × 360, 768, 1280 px): no horizontal overflow, OK / Cancel on screen, every tab's last button reachable; save flows below |
| Restart of the test server with the saved section | running values = saved values, no changes waiting; CORS allows the saved origin and refuses another |

## Acceptance criteria

| AC | Evidence | Status |
|---|---|---|
| AC-1 Saved tabs used after a restart | API test "POST saves the keys of one tab in the section …"; module test "fromUser reads only the serverSettings section"; restart of the test server: `heartbeatIntervalSec` 5 and `allowedOrigins` in use, `changes` empty, `Access-Control-Allow-Origin: https://dashboard.example.com`, no header for another origin | Pass |
| AC-2 Invalid values: 400 per field, file unchanged | module test "validate reports each invalid value on its field"; API test "POST of invalid values"; Chromium: heartbeat 0 flagged before sending | Pass |
| AC-3 Stale top-level copies not read; OK keeps the section, writes no copies | module test (top-level `oidc` without secret, `ha`, `allowedOrigins` ignored); API test "the dialog OK keeps the saved section …"; Chromium: after OK the section is unchanged and no top-level copies | Pass |
| AC-4 Client secret never answered, kept when empty, cleared | module test "mergeSecrets"; API test "single sign-on …" (no `in-use-secret` / `new-secret` in any answer, `clientSecretSet`) | Pass |
| AC-5 Incomplete OIDC refused; OK breaking an enabled OIDC refused | API tests "single sign-on …" and "OK that turns security or the refresh cookie off …" (`400 oidc_conflict`, file unchanged); Chromium: four missing fields flagged in the browser, then the server's refusal with security off | Pass |
| AC-6 Settings waiting for a restart listed and shown | API tests (`changes`, `restartRequired`); Chromium: "Saved, applied at the next restart of this server: heartbeatIntervalSec, allowedOrigins" | Pass |
| AC-7 Non-administrators get 401 | API test "non-administrators get 401" | Pass |
| AC-8 Every tab usable at 360 / 768 / 1280 px | Chromium measurement (`pw7.js`): 30/30 views with no element outside the content, no horizontal scroll, actions visible, last button reachable; screenshots checked at 360 px | Pass |
| AC-9 Docs | `docs/Settings.md` (From the editor), `HowTo-High-Availability.md`, `HowTo-Project-Runtimes.md`, `oidc-security.md`, Known limitations in `docs/index.md`, CHANGELOG | Pass |

## Found and fixed during verification

- Long tabs pushed OK / Cancel below the screen (also the Scaling tab of spec 022): the global
  `.mat-mdc-dialog-content { max-height: unset !important }` disabled the dialog's scrolling; the Settings dialog now
  caps its content height (ADR-004 consequence, recorded in AGENTS notes).
- On a phone the System tab's left column was narrower than the right one: both take the full width below 600 px.

## Not covered

- Other editor dialogs are not part of this work (PRD non-goal), listed in Known limitations.
- A restart with single sign-on enabled from the editor against a real identity provider: the configuration is
  validated with the same start check (unit and API tests), but no IdP was used here.
