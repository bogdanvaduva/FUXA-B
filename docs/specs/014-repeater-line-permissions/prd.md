# PRD 014 — Permissions on DB Repeater data lines; gateway scale-script system functions

## Problem

Rows of a DB Repeater line are returned by `GET /api/daq/sql/repeater` to any
authenticated user who can name the line: the SQL runs server-side from the
saved project, but nothing scopes *which users* may read a given line's rows.
The layout side menu fed from a data set (spec 010) therefore filters items
only in the browser, and the underlying rows remain readable by direct API
calls (documented known limitation).

## Requirements

- **FR‑1 Line permission fields.** `RepeaterDataLine` gains the same optional
  permission fields as gauges/devices: `permission` (groups bitmask) and
  `permissionRoles` (`{show, enabled}`), set from the line dialog's Access
  button (the shared permission dialog). Unset = unrestricted (legacy lines
  unchanged).
- **FR‑2 Server enforcement.** The repeater endpoint evaluates the line's
  permission with `runtime.checkPermission` (groups or roles mode as
  configured) and answers **403** when the requester is not `enabled`. This
  protects every consumer of DB lines (Repeater controls and the DB‑fed
  navigation alike) at the data layer, not just in presentation.
- **FR‑3 Editor.** The DB line dialog offers the Access setting (DB lines
  only — URL lines are fetched by the client from the URL itself and cannot
  be scoped server‑side; documented).
- **FR‑4 Gateway scale-script system functions.** The gateway registers the
  device-backed system functions for its scale scripts (`$getTag`, `$setTag`,
  `$getTagId`, `$getDevice`, `$enableDevice`, `$getDeviceProperty`,
  `$setDeviceProperty`) against its local devices. *(Amended 2026‑12‑14:)*
  a script sees only the devices of its own project (a copied project shares
  device and tag ids), also across `await`. Main-server-only functions
  (`$setView`, `$sendMessage`, alarms, `$getHistoricalTags`, tag DAQ settings)
  stay unavailable on a gateway (documented).
- **FR‑5 Docs.** HowTo‑Repeater (DB line permission + what it does not cover),
  HowTo‑Gateway (system functions), known limitations bullet updated, CHANGELOG.

## Acceptance criteria

- **AC‑1** Given a DB line with `permission` bits, **when** a user without
  those groups calls `/api/daq/sql/repeater` for it, **then** the answer is
  403; with the group it is 200 with rows. Same for roles mode via
  `permissionRoles.enabled`.
- **AC‑2** Given a line without permission fields, **then** behavior is
  exactly as before (existing repeater API tests pass unchanged).
- **AC‑3** The DB‑fed navigation with a protected line: unauthorized users
  get no menu items from the line (fetch fails → static fallback stays).
- **AC‑4** Full server suite green; client builds (editor field).
- **AC‑5** Given a scale script using `$getTag`/`$setTag` on a gateway device,
  **then** it runs against the gateway's local devices (read composition and
  write side-effect observed through the proxy).
