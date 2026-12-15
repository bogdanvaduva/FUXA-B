# PRD 022 — Scaling settings in the editor

Status: Approved 2026-12-15 by the project owner ("make a plan, spec, task, implementation and verify. I
approve them all"), together with the plan, design, tasks and the verification gate.

## Problem

The scaled mode, the live-value window and the history write queue (spec 021) can only be set by editing
the server's `_appdata/settings.js` by hand and restarting it. In detail:

1. **No user interface.** The editor's Settings dialog has no place for them; an administrator needs
   file access to the server.
2. **The settings saved by the editor never carry them.** The editor saves `mysettings.json`, and the
   server reads `scale`, `liveValues` and `daqQueue` only from `settings.js`, so even a hand-written entry
   in `mysettings.json` is ignored.
3. **The Redis password leaks.** `GET /api/settings` returns the whole `scale` block, password included,
   to administrators, and the public copy (non-administrators) includes the Redis address and password.
4. **Nothing says what is in use.** The role and node name can be overridden by `FUXA_ROLE` / `FUXA_NODE`,
   and a changed setting takes effect only after a restart; an administrator can't see either.
5. **Redis can't be checked before it is used.** A wrong address is found only in the log after a restart,
   while the server keeps waiting for Redis and processes nothing.

## Users

- **SCADA administrator** who sets up a cluster (front servers and workers) or tunes one server.
- **Integrator** who prepares servers and wants to verify Redis before switching the scaled mode on.

## Goals

- An administrator sets every scaling setting of a server from the editor, with validation.
- Secrets never reach the browser.
- The editor shows what this server runs with now, what the environment overrides, and when a restart
  is needed.

## Non-goals

- Settings shared by the whole cluster through the project store: each server keeps its own settings
  (ADR-001). Setting a worker from the editor (workers serve no editor; see FR-8).
- Changing the scaled mode, role or Redis while the server runs: they apply at the next start (ADR-002).
- Restarting the server process from the editor.
- High availability settings (`ha`), which keep their current way of being set.

## Functional requirements

- **FR-1 Settings page.** The editor's Settings dialog has a *Scaling* tab with: scaled mode on/off, role
  (front, worker, both), node name, Redis (address `redis://` / `rediss://`, or Sentinel list with master
  name; password; TLS; key prefix), heartbeat, command time limit, shard lease, minimum rebalance interval,
  stream lengths (values, events, commands), live-value window, and history queue (bound, flush interval,
  batch size).
- **FR-2 Save.** *Save* stores them in the server's user settings (`mysettings.json`), separately from the
  dialog's OK, and the server reads them back at start, over `settings.js`.
- **FR-3 Validation.** The server refuses invalid values with a message per field (type, range, the Redis
  address form, Sentinel entries, the prefix characters, a shard lease not longer than the fencing margin
  plus two heartbeats); nothing is saved then. The editor checks the same ranges before sending.
- **FR-4 Secrets.** The Redis password is never sent to the browser, only whether one is saved. An empty
  password field keeps the saved one; *clear* removes it. `GET /api/settings` no longer contains the Redis
  password, and its public copy contains no scaling settings at all.
- **FR-5 State in use.** The tab shows what the server runs with now (scaled mode, role, node, start-check
  state and reason) and the project storage type (the scaled mode needs PostgreSQL).
- **FR-6 Environment.** When `FUXA_ROLE` or `FUXA_NODE` (or `FUXA_HA_NODE`) is set, the tab shows it and
  that it wins over the saved value.
- **FR-7 Apply.** The live-value window applies at once. The other settings apply at the next start of the
  server; the tab says *restart needed* while the saved settings differ from those in use.
- **FR-8 Test Redis.** *Test Redis* checks the entered Redis (with the saved password when the field is
  empty) with one PING and reports success with the time taken, or the error, without saving.
- **FR-9 Rights.** Only administrators read, save or test (401 otherwise).
- **FR-10 Dialog OK keeps them.** Saving the rest of the Settings dialog (OK) never changes or drops the
  saved scaling settings.

## Acceptance criteria

- **AC-1** Given an administrator, when the Scaling tab is saved with valid values, then `mysettings.json`
  holds them and, after a restart, the server runs with them (role, node, Redis, intervals, window, queue).
- **AC-2** Given an invalid value (role `x`, heartbeat 10, address `http://…`, prefix `a b`, lease 2), when
  saved, then the answer is 400 with one message per field and the file is unchanged.
- **AC-3** Given a saved Redis password, then neither `GET /api/scale/settings` nor `GET /api/settings`
  (administrator or not) contains it; the first says it is saved; saving with an empty password keeps
  it; *clear* removes it.
- **AC-4** Given `FUXA_ROLE=worker` and `FUXA_NODE=n1`, then the tab shows both as overriding the saved
  values.
- **AC-5** Given a saved change of the role, then the answer and the tab say *restart needed*; given only
  a changed window, then it applies at once and no restart is needed.
- **AC-6** Given a reachable Redis, *Test Redis* answers success with the time; given an unreachable one,
  the error, within the time limit; nothing is saved.
- **AC-7** Given a user who is not an administrator, every scaling settings route answers 401.
- **AC-8** Given saved scaling settings, when the dialog's OK saves the other settings, then the scaling
  settings in the file are unchanged.
- **AC-9** The server and client suites pass, lint is clean, the client builds, the tab works in a
  browser against a running server, and the docs are updated.
