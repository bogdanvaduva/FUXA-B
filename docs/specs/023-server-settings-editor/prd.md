# PRD 023 — Server settings in the editor, and a Settings dialog for every screen size

Status: Approved 2026-12-15 by the project owner ("add any other setting that needs to be added to the
editor. make sure the editor tabs are screen friendly that means readable/usable from any screen size.
make plan, spec, task, implementation and verify. i approve them all"), together with the plan, design,
tasks and the verification gate.

## Problem

1. **Settings without a user interface.** Many settings of `settings.js` can only be changed by editing
   the file on the server: the HTTP request log level, the heartbeat, the allowed browser origins (CORS),
   the API and sign-in rate limits, history (DAQ) on/off and its file split, the device stale-read
   watchdog, the webcam snapshot clean-up, the plugin installation options, the unsafe Node-RED modules,
   high availability, the projects that run in addition to the open one, single sign-on (OpenID Connect)
   and the refresh-cookie sign-in that single sign-on needs.
2. **The editor's own copies are ignored, and must stay ignored.** The dialog's OK writes back every key
   it received, so `mysettings.json` holds stale copies of `settings.js` values (`oidc` without its
   secret, `ha`, `allowedOrigins`, the rate limits …) that the server never reads. Reading them at start
   would override `settings.js` with old values, and a stale `oidc` copy without its secret would stop the
   server from starting.
3. **Applied in memory but not at start.** OK applies the four rate limits and the unsafe Node-RED modules
   to the running server, which uses neither until a restart, and the next start reads them only from
   `settings.js`: the change looks saved but is lost.
4. **A setting can stop the server from starting.** With single sign-on on, turning off security or the
   refresh cookie (dialog OK) is accepted, and the next start fails (the OIDC check is fail-closed).
5. **The dialog does not fit small screens.** It is 810 px wide with a 700 px minimum and fixed field
   widths: on a phone or a narrow window the tabs scroll sideways, fields are cut, buttons are off-screen.

## Users

- **SCADA administrator** who configures a server without file access to it.
- **Operator / engineer on a tablet or phone** who opens the editor's settings away from a desk.

## Goals

- Every setting that an administrator reasonably changes during operation can be set in the editor, with
  validation, and secrets never reach the browser.
- The editor says what the server runs with now and which saved settings wait for a restart.
- No setting saved from the editor can stop the server from starting.
- Every tab of the Settings dialog is readable and usable from 320 px wide screens to desktops.

## Non-goals

- Bootstrap and file-system settings stay in `settings.js` / environment: `uiPort` (shown read-only),
  `uiHost`, `basePath`, `httpStatic`, `https`, `apiMaxLength`, `disableServer`, `logDir`, `dbDir`,
  `webcamSnapShotsDir`. A wrong value makes the server unreachable or writes outside its folders, and
  a browser cannot repair it.
- Reverse proxies (`proxies`): their headers carry service keys and their targets are arbitrary URLs
  reached by the server; they stay in `settings.js`.
- The gateway role (`role`, `gateway`), a separate headless deployment without an editor.
- Project storage pool options (`maxPoolSize`, `connectionTimeout`), read by the storage backends.
- Applying the new settings without a restart (ADR-002), restarting from the editor.
- Making every other dialog of the editor responsive: this work covers the Settings dialog tabs.

## Functional requirements

- **FR-1 Server tab.** HTTP request log level (dev, combined, common, short, tiny, none), heartbeat
  interval, allowed origins (one per line), API rate limit (window, requests), sign-in rate limit (window,
  requests), history on/off, history file split (hours, 0 = one file), device stale-read watchdog, webcam
  snapshot clean-up and retention days, plugin auto-install, install time limit, npm registry, offline
  bundle folder, unsafe Node-RED modules (with a warning).
- **FR-2 Availability tab.** High availability on/off, node name, lease seconds; the projects that run in
  addition to the open one, chosen from the projects of the store (names not in the store are kept and
  marked).
- **FR-3 Single sign-on tab.** Every `oidc` field: on/off, button label, issuer, client id, client secret,
  redirect URI, scope, username / full-name / groups claims, group mapping (one `IdP group = FUXA group`
  per line), auto-create users, default group, link existing users, sync groups on login, token endpoint
  authentication, clock tolerance, page after login.
- **FR-4 Sign-in.** The System tab sets the refresh-cookie sign-in and its expiration (saved with OK).
- **FR-5 Save.** Each of the three tabs has its own *Save*, separate from OK; the values are stored in the
  server's `mysettings.json`, in a section of their own, and read at the next start over `settings.js`.
  Stale copies written by older editors are not read.
- **FR-6 Validation.** The server refuses invalid values with a message per field (type, range, list
  sizes, URL forms, names); nothing is saved then. The editor checks the same ranges before sending.
  With single sign-on on, the whole configuration must pass the start-up check of the server.
- **FR-7 Secrets.** The OIDC client secret is never sent to the browser, only whether one is saved; an
  empty field keeps it, *clear* removes it.
- **FR-8 Start safety.** OK refuses a security change (security off, refresh cookie off, user roles
  switched) that would make the single sign-on saved for the next start invalid.
- **FR-9 State.** Each tab shows the settings waiting for a restart; the Availability tab shows the
  environment overrides (`FUXA_HA_ENABLED`, `FUXA_HA_NODE`) and that high availability needs the
  PostgreSQL project storage; the Single sign-on tab shows when security or the refresh cookie is off.
- **FR-10 In memory.** OK no longer applies the rate limits and the unsafe Node-RED modules in memory.
- **FR-11 Any screen.** The Settings dialog fits the viewport width (no horizontal scroll of the dialog
  or a tab) from 320 px up, fields wrap to the next line and shrink to the available width, labels stay
  readable, the tab bar scrolls, and every button is reachable.
- **FR-12 Access.** Only administrators read or change the new routes.

## Acceptance criteria

- **AC-1** Saving each tab writes the section of `mysettings.json`; after a restart the server runs with
  the saved values (log level, heartbeat, origins, rate limits, HA, runtime projects, OIDC …).
- **AC-2** Invalid values answer 400 with a message per field, and the file is unchanged.
- **AC-3** A stale top-level copy (e.g. `oidc` without a secret, `ha`, `allowedOrigins`) in
  `mysettings.json` does not change the settings at start; OK no longer writes top-level copies of the new
  keys, and keeps the saved section.
- **AC-4** The client secret never appears in any answer; an empty field keeps it, *clear* removes it.
- **AC-5** An enabled OIDC configuration that would fail the start-up check is refused on Save; OK that
  turns off security or the refresh cookie while it is enabled is refused.
- **AC-6** The answer lists the settings waiting for a restart; the tab shows them.
- **AC-7** Non-administrators get 401.
- **AC-8** At 360 px, 768 px and 1280 px wide, every tab of the dialog has no horizontal overflow, and its
  fields and buttons are visible and usable.
- **AC-9** Docs: the settings page, the relevant how-tos, Known limitations and CHANGELOG describe it.
