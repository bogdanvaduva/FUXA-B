# PRD 019 — Fixes for four known limitations

## Problem

The **Known limitations** list in `docs/index.md` had grown with the recent specs instead of
shrinking. Four of its items are fixable in code:

1. **URL-fed navigation is filtered in the browser only.** The browser fetches a URL line, so whoever
   can open the URL reads all its rows, and a line permission (spec 014) cannot apply.
2. **SQLite has no time limit on a visibility view** (spec 017). A slow view holds up the view that
   opens and every other query of the SQLite project store on the same connection.
3. **Plugins reach other servers only at their next start, and gateways not at all** (spec 018).
4. **Gateway backfill can be stored twice after a main server restart or failover** (spec 016: the
   memory of received samples is per process).

## Requirements

- **FR‑1** A Repeater URL line can be loaded by the server (`url_server`). The server fetches the URL
  saved in the project, never one from the request: absolute http(s) only, with a time limit (10 s)
  and a size limit (10 MB). It parses JSON (with the data path) and CSV with the client's rules,
  enforces the line permission (403) and, for the line of the layout navigation, the per-row
  filter of spec 015. The editor offers the option and the Access button for such lines.
- **FR‑2** On SQLite, the rule rows of a visibility binding are read on a read-only connection of
  their own, interrupted after 5 s (as the PostgreSQL statement timeout). The elements of the
  interrupted name stay hidden; the other names are still decided; the project store connection is
  not affected.
- **FR‑3** A plugin recorded or removed in a PostgreSQL project store notifies the other servers of
  the store (`fuxa_project` channel, `plugins: true`, `tables: []` so older servers ignore it). They
  sync their plugins with the list while they run, one sync at a time, and restart their runtime
  when a plugin was installed and they process the project. A reconnected listener syncs too.
- **FR‑4** The main server sends a gateway, with its configuration, the plugins its devices need
  (`plugins: [{ name, version }]`, the version recorded in the project store, else the installed
  one, else the registry default), part of the configuration revision. The gateway installs the
  missing ones (same `plugins.autoInstall` / `installTimeout` rules) before it starts the devices.
  An older main server or gateway ignores the field.
- **FR‑5** Before storing a backfill batch, the gateway proxy asks DAQ which timestamps it already
  holds for each tag in the batch's time span (one query per tag per batch) and drops those samples.
  If DAQ cannot be read, the samples are stored (at least once) and a warning is logged. The
  in-memory check of spec 016 stays.
- **FR‑6** Docs: Known limitations (one item removed, three shortened), HowTo-Repeater, Settings,
  HowTo-Gateway, CHANGELOG.

## Acceptance criteria

- **AC‑1** Given a URL line with `url_server`, **when** a user asks for its rows, **then** the server
  answers the items of the saved URL; the navigation line answers only the rows the user may open;
  a line permission answers 403 before any fetch; a line without the option answers 404; a failing,
  slow or too large source answers an error.
- **AC‑2** Given a SQLite view that never finishes, **when** a view with a binding to it opens,
  **then** the evaluation returns within the limit with those elements hidden and the other
  bindings decided, and the store still answers.
- **AC‑3** Given a PostgreSQL store, **when** a plugin is recorded or removed, **then** a NOTIFY with
  `plugins: true` is sent, and a notice of another server reaches the change callback as
  `{ plugins: true }`. The runtime syncs once per notice (notices during a sync: one more sync),
  restarts only when a plugin was installed, and syncs after a listener reconnection.
- **AC‑4** Given a gateway configuration with plugins, **when** the gateway applies it, **then** the
  plugins are installed before the devices are created; a changed list is sent again without
  restarting unchanged devices; a configuration without plugins starts the devices as before.
  `requiredBy` maps device types to plugins at the recorded version; `ensureInstalled` installs and
  loads the missing ones, honours `autoInstall` off and never passes an invalid entry to npm.
- **AC‑5** Given DAQ already holds some samples of a backfill chunk and the hub remembers none (a
  restarted main server), **when** the chunk arrives, **then** only the samples DAQ lacks are
  stored, with one DAQ query per tag; when DAQ cannot be read, all are stored.
- **AC‑6** Full server suite (with PostgreSQL) and client tests green; client lint clean; the client
  builds.
