# ADR-002: Missing plugins are installed during the runtime init, after the project store opens

Status: Accepted 2026-12-14.

## Context
Today `plugins.init` runs alongside `project.init`. It scans the local package folder and loads
what it finds. The runtime start (devices, alarms, scripts, scheduler, project runtimes) and the
HTTP listen wait for `init-runtime-ok`, which waits for `init-plugins-ok`, `init-users-ok` and
`init-project-ok`. To install what the store lists, the plugins step needs the open store, and must
end before anything uses a driver.

## Decision
* `runtime/index.js` starts `plugins.init(settings, logger, store)` when `project.init` has
  settled. If the store failed to open, it passes no store and the plugins start from the local
  scan, as today. `init-plugins-ok` is emitted when `plugins.init` settles, whatever happened to
  individual plugins.
* `plugins.init` reads the list, seeds it if needed (ADR-003), then installs the missing ones one
  at a time through the existing npm queue, at their recorded versions. It only does this with
  `plugins.autoInstall` on; with it off, it logs the missing ones. Then it loads every plugin, as
  today.
* Each install has a time limit (`plugins.installTimeout`, 300 s). At the limit the npm process is
  stopped and the install fails. A failure is logged and kept as the plugin's `installError`, and
  the next plugin goes on.
* A plugin already installed at another version is left as it is and the difference is logged.

## Consequences
* The HTTP server listens only after the installs. The start of a server with many missing plugins
  is slower, once.
* The time limit needs a way to stop the npm process: `installPackage(name, version, { timeoutMs })`
  in the npm runtime service.
* The order is now project store first, then plugins: a slow project store delays the plugins step
  as much as it already delays the start.
