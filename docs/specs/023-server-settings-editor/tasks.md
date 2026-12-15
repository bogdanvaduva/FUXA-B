# Tasks 023

Design: [design.md](design.md). Status: in progress.

| Task | Status | Commit |
|---|---|---|
| TASK-001 | To do | |
| TASK-002 | To do | |
| TASK-003 | To do | |
| TASK-004 | To do | |
| TASK-005 | To do | |

## TASK-001 Settings module and start-up read (FR-5, FR-6, FR-7, FR-10; AC-2, AC-3, AC-4)
`runtime/server-settings.js`; `main.js` reads `serverSettings`.
- **Given** `serverSettings.ha.enabled: true` and a top-level `oidc` without a secret, **when** read at
  start, **then** HA is on and `settings.oidc` is the one of `settings.js`.
- **Given** each invalid value of data-model §2, **then** `validate` reports its field and keeps the rest.
- **Given** a saved secret and an empty requested one, **then** it is kept; with `clearClientSecret`, removed.
- **Given** an enabled OIDC without issuer, **then** `oidcErrors` reports `oidc.issuer`.
- **Given** a changed heartbeat and `ha.enabled`, **then** `changes` lists both; `sanitize` has no secret.

## TASK-002 Routes and the `/api/settings` guard (FR-5–FR-10, FR-12; AC-1–AC-7)
- **Given** an admin, **when** GET, **then** next and running values (sanitized), changes, env, projects.
- **Given** a valid POST of one group, **then** only its keys are written, other keys of the file kept,
  `runtime.settings` unchanged, `restartRequired` true.
- **Given** invalid values or an incomplete enabled OIDC, **then** 400 with errors, file unchanged.
- **Given** a non-admin, **then** 401.
- **Given** a saved section, **when** OK sends top-level `ha` / `oidc` and no section, **then** the file keeps
  the section and has no top-level copies; the rate limits in memory are unchanged.
- **Given** an enabled OIDC of the next start, **when** OK turns security or the refresh cookie off,
  **then** 400 `oidc_conflict`, file unchanged.

## TASK-003 Client tabs (FR-1–FR-4, FR-6, FR-9)
`_helpers/server-settings.ts`, service, tabs, `en.json`; `client/test/server-settings.test.cjs`.
- **Given** the server answer, **when** mapped to the form and back, **then** the same values; origins and
  projects parsed one per line; mapping lines parsed; the secret sent only when typed.
- **Given** out-of-range values, **then** `checkServerForm` reports them; ranges equal the server's.

## TASK-004 Responsive Settings dialog (FR-11; AC-8)
- **Given** widths 360, 768, 1280 px, **when** each tab is shown, **then** no horizontal overflow of the
  dialog or the tab, and the Save/OK buttons are in view after scrolling.

## TASK-005 Docs and verification (AC-9)
`docs/Settings.md`, `docs/HowTo-High-Availability.md`, `docs/oidc-security.md`, Known limitations,
CHANGELOG, AGENTS notes, verify report.
