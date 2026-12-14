# PRD 012 — Tag permissions per running project; persistent gateway backfill

## Problem

Two limitations remained after spec 011 (see `docs/index.md` known limitations):

1. **Tag/device read‑write permissions covered only the open project.** The
   upstream `tag-permission` module is a singleton whose index is built from the
   open project's devices; the devices of additional running projects
   (`runtimeProjects`) were unrestricted, and every runtime‑project device
   update rewrote the shared index.
2. **Gateway backfill was in‑memory only.** A gateway restart lost the samples
   buffered while disconnected.

## Requirements

- **FR‑1 Per‑runtime indexes.** `tag-permission` becomes a factory:
  `create()` returns an independent index (own restricted‑tag/device maps,
  caches and async context); the module export stays the default instance.
  Each devices manager owns one index — the open project's manager uses the
  default instance (so the HTTP APIs and runtime handlers that talk to the
  open project keep working unchanged), each project runtime gets a fresh
  one built from its own project's devices.
- **FR‑2 Scoped runtime checks.** Socket paths that act on a socket's project
  (device‑value writes, DAQ queries, tag subscriptions, value broadcasts)
  evaluate against that project's index: `scopeOf` carries the scope's
  `tagPermission`, `sendDeviceValuesTo` resolves the index of its project,
  and a socket's cached read filter is invalidated when the index instance
  changes.
- **FR‑3 Persistent backfill.** The gateway appends buffered items to a local
  file (`gateway.backfillFile`, default `<workDir>/gateway-backfill.jsonl`)
  as they are buffered; on startup it reloads them (subject to the same
  bound and config filtering); the file is truncated after a successful
  backfill send *(amended 2026‑12‑14: with a main server that confirms
  backfill chunks, each chunk is removed only once confirmed — spec 011
  Amendments)* and rewritten when the bound drops items or the config
  removes devices. Write failures are logged once and degrade to in‑memory
  buffering.
- **FR‑4 Docs.** Remove the two limitations from `docs/index.md`; update
  HowTo‑Gateway/Architecture backfill notes and the CHANGELOG.

## Acceptance criteria

- **AC‑1** Given two devices managers (open + a created runtime instance)
  with different restricted tags, **then** each index reports only its own
  restrictions (`isActive`/`check`/`canReadInContext` isolated), and the
  default instance is unaffected by the other's rebuild.
- **AC‑2** Given a gateway disconnected with buffered samples, **when** the
  gateway process restarts (new agent, same backfill file) and reconnects,
  **then** the samples are backfilled to DAQ as without the restart, and the
  backfill file is empty afterwards.
- **AC‑3** Existing tag‑permission, devices, gateway and runtime suites stay
  green (full server suite at baseline + new tests).
